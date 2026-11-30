<?php

namespace App\Support;

/**
 * Shrinks a chart's computed result to something worth spending prompt tokens on: the top 8
 * categories by value for grouped charts, as-is for a KPI/gauge, and just a row/point count for
 * the bulky types (table/scatter/heatmap).
 */
class ChartCondenser
{
    public static function condense(string $chartType, array $result): mixed
    {
        if ($chartType === 'gauge' || $chartType === 'kpi') {
            return $result;
        }

        if ($chartType === 'feed') {
            return ['latest' => array_slice($result['items'] ?? [], 0, 5)];
        }

        if ($chartType === 'table') {
            return ['row_count' => count($result['rows'] ?? [])];
        }

        if ($chartType === 'scatter') {
            return ['point_count' => count($result['points'] ?? [])];
        }

        if ($chartType === 'heatmap') {
            $topCells = collect($result['cells'] ?? [])->sortByDesc('value')->take(8)->values()->all();

            return ['top_cells' => $topCells, 'total_cells' => count($result['cells'] ?? [])];
        }

        if (isset($result['series'])) {
            return [
                'labels' => array_slice($result['labels'] ?? [], 0, 12),
                'series' => collect($result['series'])->take(6)
                    ->map(fn ($s) => ['name' => $s['name'] ?? '', 'values' => array_slice($s['values'] ?? [], 0, 12)])->all(),
            ];
        }

        $labels = $result['labels'] ?? [];
        $values = $result['values'] ?? [];
        $pairs = collect($labels)->map(fn ($label, $i) => ['label' => $label, 'value' => $values[$i] ?? 0])
            ->sortByDesc('value')
            ->take(8)
            ->values()
            ->all();

        return ['top' => $pairs, 'category_count' => count($labels)];
    }
}
