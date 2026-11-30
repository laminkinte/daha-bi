<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\AnalysisReport;
use App\Models\Chart;
use App\Models\Dashboard;
use App\Services\ChartDataService;
use Illuminate\Http\Request;
use Illuminate\Support\Str;
use PhpOffice\PhpSpreadsheet\Cell\Coordinate;
use PhpOffice\PhpSpreadsheet\Spreadsheet;
use PhpOffice\PhpSpreadsheet\Worksheet\Worksheet;
use PhpOffice\PhpSpreadsheet\Writer\Xlsx;
use Symfony\Component\HttpFoundation\Response;
use Throwable;

class DashboardExportController extends Controller
{
    public function __construct(protected ChartDataService $chartData)
    {
    }

    /**
     * A real .xlsx workbook — one sheet per chart, with that chart's actual computed data (the
     * same aggregate a viewer sees on screen), not just a text summary. Charts that fail to
     * compute are skipped rather than failing the whole export.
     */
    public function excel(Request $request, Dashboard $dashboard)
    {
        $this->authorize('view', $dashboard);

        // The whole dataset row: computing a chart needs data_source_id (row-level security, via
        // dataSource) and updated_at (cache key). Loading only id/name/columns made every chart
        // fail and the workbook come out empty.
        $dashboard->load('charts.dataset.dataSource');

        $spreadsheet = new Spreadsheet();
        $spreadsheet->removeSheetByIndex(0);

        $usedTitles = [];

        foreach ($dashboard->charts as $chart) {
            if (! $chart->dataset) {
                continue;
            }

            try {
                // The chart's own saved filters apply, exactly as on screen (e.g. a "Cancelled /
                // Returned" tile counts only those statuses).
                $data = $this->chartData->run($chart->dataset, $chart->type, $chart->config ?? [], $chart->filters ?? [], $request->user());
            } catch (Throwable $e) {
                // One broken chart shouldn't sink the export, but it must not fail silently either.
                report($e);
                continue;
            }

            $sheet = $spreadsheet->createSheet();
            $sheet->setTitle($this->uniqueSheetTitle($chart->title, $usedTitles));
            $this->writeChart($sheet, $chart, $data);
        }

        if ($spreadsheet->getSheetCount() === 0) {
            $spreadsheet->createSheet()->setTitle('No data')
                ->setCellValue('A1', 'This dashboard has no charts with computable data to export.');
        }

        $filename = Str::slug($dashboard->name ?: 'dashboard').'.xlsx';
        $writer = new Xlsx($spreadsheet);

        return response()->streamDownload(function () use ($writer) {
            $writer->save('php://output');
        }, $filename, [
            'Content-Type' => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        ]);
    }

    /**
     * An analysis report as a workbook: a "Report" sheet with the write-up in reading order
     * (title, summary, headings, text, callouts, chart captions), then one sheet of live data per
     * chart it shows, the same way a dashboard export does.
     */
    public function reportExcel(Request $request, AnalysisReport $analysisReport)
    {
        $this->authorize('view', $analysisReport);

        $user = $request->user();
        $charts = Chart::whereIn('id', $analysisReport->chartIds())
            ->whereHas('dashboard', fn ($q) => $q->where('organization_id', $analysisReport->organization_id))
            ->with('dataset.dataSource', 'dashboard')
            ->get()
            ->filter(fn (Chart $c) => $user->can('view', $c))
            ->keyBy('id');

        $spreadsheet = new Spreadsheet();
        $doc = $spreadsheet->getActiveSheet();
        $doc->setTitle(mb_substr(__('Report'), 0, 31));
        $usedTitles = [mb_strtolower($doc->getTitle()) => 1];

        // Chart sheets first, so the write-up can name the sheet each chart's data is on.
        $sheetFor = [];
        foreach ($analysisReport->chartIds() as $id) {
            $chart = $charts->get($id);
            if (! $chart?->dataset) {
                continue;
            }
            try {
                $data = $this->chartData->run($chart->dataset, $chart->type, $chart->config ?? [], $chart->filters ?? [], $user);
            } catch (Throwable $e) {
                report($e);
                continue;
            }
            $sheet = $spreadsheet->createSheet();
            $sheet->setTitle($this->uniqueSheetTitle($chart->title, $usedTitles));
            $this->writeChart($sheet, $chart, $data);
            $sheetFor[$id] = $sheet->getTitle();
        }

        $row = 1;
        $write = function (string $text, array $font = [], bool $wrap = true) use ($doc, &$row) {
            $doc->setCellValue("A{$row}", $text);
            $style = $doc->getStyle("A{$row}");
            $style->getAlignment()->setWrapText($wrap)->setVertical('top');
            if ($font) {
                $f = $style->getFont();
                if (! empty($font['bold'])) {
                    $f->setBold(true);
                }
                if (! empty($font['italic'])) {
                    $f->setItalic(true);
                }
                if (! empty($font['size'])) {
                    $f->setSize($font['size']);
                }
                if (! empty($font['color'])) {
                    $f->getColor()->setRGB($font['color']);
                }
            }
            $row++;
        };
        $plain = fn (?string $t) => trim(preg_replace('/\*\*(.+?)\*\*/u', '$1', (string) $t));

        $write($analysisReport->title, ['bold' => true, 'size' => 16]);
        $byline = collect([$analysisReport->user?->name, ($analysisReport->published_at ?? $analysisReport->updated_at)?->toDateString()])->filter()->implode(' · ');
        if ($byline) {
            $write($byline, ['color' => '6B7280']);
        }
        $row++;
        if ($plain($analysisReport->summary) !== '') {
            $write(__('Executive summary'), ['bold' => true, 'size' => 12]);
            $write($plain($analysisReport->summary));
            $row++;
        }

        $tones = ['insight' => __('Key insight'), 'positive' => __('Good news'), 'risk' => __('Watch out')];
        $blocks = array_values($analysisReport->blocks ?? []);
        $hasWriting = fn (array $b) => ($b['type'] ?? '') === 'chart' || (($b['type'] ?? '') !== 'heading' && $plain($b['text'] ?? '') !== '');
        foreach ($blocks as $i => $block) {
            $type = $block['type'] ?? '';
            if ($type === 'heading') {
                // A heading with nothing under it (an unfilled section of the starting layout) is left out.
                $filled = false;
                for ($j = $i + 1; $j < count($blocks) && ($blocks[$j]['type'] ?? '') !== 'heading'; $j++) {
                    if ($hasWriting($blocks[$j])) {
                        $filled = true;
                        break;
                    }
                }
                if (! $filled || $plain($block['text'] ?? '') === '') {
                    continue;
                }
                $row++;
                $write($plain($block['text']), ['bold' => true, 'size' => 13]);
            } elseif ($type === 'text' && $plain($block['text'] ?? '') !== '') {
                $write($plain($block['text']));
            } elseif ($type === 'callout' && $plain($block['text'] ?? '') !== '') {
                $write(($tones[$block['tone'] ?? 'insight'] ?? $tones['insight']).': '.$plain($block['text']), ['bold' => true]);
            } elseif ($type === 'chart') {
                $id = (int) ($block['chart_id'] ?? 0);
                $chart = $charts->get($id);
                $line = $chart
                    ? __('Chart: :title', ['title' => $chart->title]).(isset($sheetFor[$id]) ? ' — '.__('data on the sheet ":sheet"', ['sheet' => $sheetFor[$id]]) : '')
                    : __('This chart is no longer available.');
                $write($line, ['italic' => true, 'color' => '4B5563']);
                if ($plain($block['caption'] ?? '') !== '') {
                    $write($plain($block['caption']), ['italic' => true]);
                }
            }
        }

        $doc->getColumnDimension('A')->setWidth(110);
        $spreadsheet->setActiveSheetIndex(0);

        $filename = (Str::slug($analysisReport->title) ?: 'report').'.xlsx';
        $writer = new Xlsx($spreadsheet);

        return response()->streamDownload(function () use ($writer) {
            $writer->save('php://output');
        }, $filename, [
            'Content-Type' => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        ]);
    }

    /**
     * Excel sheet names: max 31 chars, no : \ / ? * [ ], and must be unique within the workbook —
     * two charts sharing a title is common (e.g. duplicated charts), so a numeric suffix disambiguates.
     *
     * @param  array<string, int>  $usedTitles
     */
    protected function uniqueSheetTitle(string $title, array &$usedTitles): string
    {
        $clean = preg_replace('/[:\\\\\/?*\[\]]/', '', $title);
        $clean = trim((string) $clean) ?: 'Chart';
        $base = mb_substr($clean, 0, 31);

        $key = mb_strtolower($base);
        if (! isset($usedTitles[$key])) {
            $usedTitles[$key] = 1;

            return $base;
        }

        $usedTitles[$key]++;
        $suffix = ' ('.$usedTitles[$key].')';

        return mb_substr($base, 0, 31 - mb_strlen($suffix)).$suffix;
    }

    protected function cellRef(int $columnIndex, int $row): string
    {
        return Coordinate::stringFromColumnIndex($columnIndex).$row;
    }

    protected function writeChart(Worksheet $sheet, Chart $chart, array $data): void
    {
        $sheet->setCellValue('A1', $chart->title);
        $sheet->getStyle('A1')->getFont()->setBold(true)->setSize(14);

        $headerRow = 3;
        $config = $chart->config ?? [];

        if (isset($data['columns'], $data['rows'])) {
            $this->writeTable($sheet, $headerRow, $data['columns'], $data['rows']);
        } elseif (isset($data['value'])) {
            $sheet->setCellValue('A'.$headerRow, $config['agg'] ?? 'value');
            $sheet->setCellValue('B'.$headerRow, $data['value']);
            $sheet->getStyle('A'.$headerRow)->getFont()->setBold(true);
        } elseif (isset($data['series'])) {
            $this->writeMultiSeries($sheet, $headerRow, $config, $data);
        } elseif (isset($data['labels'], $data['values'])) {
            $this->writeSingleSeries($sheet, $headerRow, $config, $data['labels'], $data['values']);
        } elseif (isset($data['points'])) {
            $this->writePoints($sheet, $headerRow, $config, $data['points']);
        } elseif (isset($data['cells'])) {
            // Heatmap: one row per (column, row) cell.
            $this->writeTable($sheet, $headerRow, [$config['x_field'] ?? 'x', $config['y_field'] ?? 'y', 'value'], array_map(
                fn ($c) => [($config['x_field'] ?? 'x') => $c['x'], ($config['y_field'] ?? 'y') => $c['y'], 'value' => $c['value']],
                $data['cells']
            ));
        } elseif (isset($data['items'])) {
            // Activity feed: newest first.
            $this->writeTable($sheet, $headerRow, ['when', 'what', 'status', 'amount'], array_map(
                fn ($i) => ['when' => $i['at'] ?? null, 'what' => $i['title'] ?? null, 'status' => $i['tag'] ?? null, 'amount' => $i['value'] ?? null],
                $data['items']
            ));
        }

        foreach (range('A', 'H') as $col) {
            $sheet->getColumnDimension($col)->setAutoSize(true);
        }
    }

    protected function writeTable(Worksheet $sheet, int $row, array $columns, array $rows): void
    {
        $columns = array_values($columns);

        foreach ($columns as $i => $name) {
            $sheet->setCellValue($this->cellRef($i + 1, $row), $name);
        }
        $sheet->getStyle("A{$row}:".$this->cellRef(count($columns), $row))->getFont()->setBold(true);

        $row++;
        foreach ($rows as $r) {
            foreach ($columns as $i => $name) {
                $sheet->setCellValue($this->cellRef($i + 1, $row), $r[$name] ?? null);
            }
            $row++;
        }
    }

    protected function writeSingleSeries(Worksheet $sheet, int $row, array $config, array $labels, array $values): void
    {
        $sheet->setCellValue('A'.$row, $config['x_field'] ?? 'Label');
        $sheet->setCellValue('B'.$row, $config['y_field'] ?? 'Value');
        $sheet->getStyle("A{$row}:B{$row}")->getFont()->setBold(true);

        $row++;
        foreach ($labels as $i => $label) {
            $sheet->setCellValue('A'.$row, $label);
            $sheet->setCellValue('B'.$row, $values[$i] ?? null);
            $row++;
        }
    }

    protected function writeMultiSeries(Worksheet $sheet, int $row, array $config, array $data): void
    {
        $sheet->setCellValue('A'.$row, $config['x_field'] ?? 'Category');
        foreach ($data['series'] as $i => $series) {
            $sheet->setCellValue($this->cellRef($i + 2, $row), $series['name']);
        }
        $sheet->getStyle('A'.$row.':'.$this->cellRef(count($data['series']) + 1, $row))->getFont()->setBold(true);

        $row++;
        foreach ($data['labels'] as $li => $label) {
            $sheet->setCellValue('A'.$row, $label);
            foreach ($data['series'] as $si => $series) {
                $sheet->setCellValue($this->cellRef($si + 2, $row), $series['values'][$li] ?? null);
            }
            $row++;
        }
    }

    protected function writePoints(Worksheet $sheet, int $row, array $config, array $points): void
    {
        $sheet->setCellValue('A'.$row, $config['x_field'] ?? 'X');
        $sheet->setCellValue('B'.$row, $config['y_field'] ?? 'Y');
        $sheet->getStyle("A{$row}:B{$row}")->getFont()->setBold(true);

        $row++;
        foreach ($points as $p) {
            $sheet->setCellValue('A'.$row, $p['x'] ?? null);
            $sheet->setCellValue('B'.$row, $p['y'] ?? null);
            $row++;
        }
    }
}
