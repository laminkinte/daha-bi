<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Chart;
use App\Models\Dashboard;
use App\Services\ChartDataService;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use InvalidArgumentException;
use Symfony\Component\HttpFoundation\Response;

class ChartController extends Controller
{
    public function __construct(protected ChartDataService $chartData)
    {
    }

    public function store(Request $request, Dashboard $dashboard)
    {
        $this->authorize('update', $dashboard);

        $validated = $request->validate([
            'dataset_id' => ['required', 'exists:datasets,id'],
            'title' => ['required', 'string', 'max:255'],
            'type' => ['required', Rule::in(Chart::TYPES)],
            'config' => ['nullable', 'array'],
            'filters' => ['nullable', 'array'],
            'position' => ['nullable', 'array'],
        ]);

        $validated['config'] ??= [];

        $this->authorize('useDataset', [$dashboard, \App\Models\Dataset::findOrFail($validated['dataset_id'])]);

        $chart = $dashboard->charts()->create($validated);

        return response()->json($chart, 201);
    }

    /**
     * Computes chart data for an unsaved chart definition, so the chart builder can show a live
     * preview before anything is written. Same authorization as creating a chart on this dashboard.
     */
    public function preview(Request $request, Dashboard $dashboard)
    {
        $this->authorize('update', $dashboard);

        $validated = $request->validate([
            'dataset_id' => ['required', 'exists:datasets,id'],
            'type' => ['required', Rule::in(Chart::TYPES)],
            'config' => ['nullable', 'array'],
        ]);

        $dataset = \App\Models\Dataset::findOrFail($validated['dataset_id']);
        $this->authorize('useDataset', [$dashboard, $dataset]);

        try {
            $data = $this->chartData->run($dataset, $validated['type'], $validated['config'] ?? [], [], $request->user());
        } catch (InvalidArgumentException $e) {
            throw ValidationException::withMessages(['config' => [$e->getMessage()]]);
        }

        return response()->json($data);
    }

    public function show(Request $request, Chart $chart)
    {
        $this->authorize('view', $chart);

        return $chart->load('dataset:id,name,columns');
    }

    public function update(Request $request, Chart $chart)
    {
        $this->authorize('update', $chart);

        $validated = $request->validate([
            'title' => ['sometimes', 'string', 'max:255'],
            'type' => ['sometimes', Rule::in(Chart::TYPES)],
            'config' => ['sometimes', 'array'],
            'filters' => ['nullable', 'array'],
            'position' => ['nullable', 'array'],
            // The analyst's explanation shown under the chart: what it shows and why it matters.
            'note' => ['sometimes', 'nullable', 'string', 'max:2000'],
        ]);

        if (array_key_exists('note', $validated)) {
            $validated['note'] = trim((string) $validated['note']) ?: null;
            if ($validated['note'] !== $chart->note) {
                $chart->forceFill(['note_updated_by' => $request->user()->id, 'note_updated_at' => now()]);
            }
        }

        $chart->update($validated);
        $chart->load('noteAuthor:id,name');

        return $chart;
    }

    public function destroy(Request $request, Chart $chart)
    {
        $this->authorize('update', $chart);

        $chart->delete();

        return response()->json(status: Response::HTTP_NO_CONTENT);
    }

    public function duplicate(Request $request, Chart $chart)
    {
        $this->authorize('update', $chart);

        $copy = $chart->dashboard->charts()->create([
            'dataset_id' => $chart->dataset_id,
            'title' => $chart->title.' (copy)',
            'type' => $chart->type,
            'config' => $chart->config,
            'filters' => $chart->filters,
            'position' => $chart->position,
            'note' => $chart->note,
        ]);

        return response()->json($copy->load('dataset:id,name,columns'), 201);
    }

    public function data(Request $request, Chart $chart)
    {
        $this->authorize('view', $chart);

        $extraFilters = $request->input('filters', []);
        $filters = array_merge($chart->filters ?? [], is_array($extraFilters) ? $extraFilters : []);

        try {
            $data = $this->chartData->run($chart->dataset, $chart->type, $chart->config ?? [], $filters, $request->user());
        } catch (InvalidArgumentException $e) {
            throw ValidationException::withMessages(['config' => [$e->getMessage()]]);
        }

        return response()->json($data);
    }
}
