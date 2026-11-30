<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\AnalysisReport;
use App\Models\Chart;
use App\Models\Dashboard;
use App\Services\AiPromptService;
use App\Services\AuditLogger;
use App\Services\ChartDataService;
use App\Support\ChartCondenser;
use App\Support\PlanGate;
use Illuminate\Http\Request;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use InvalidArgumentException;
use Symfony\Component\HttpFoundation\Response;

/**
 * Analysis reports: where an analyst explains their work in writing, around live charts.
 */
class AnalysisReportController extends Controller
{
    public const MAX_BLOCKS = 80;

    public function __construct(
        protected AuditLogger $auditLog,
        protected ChartDataService $chartData,
        protected AiPromptService $ai,
    ) {
    }

    public function index(Request $request)
    {
        $user = $request->user();
        $orgId = $user->current_organization_id;
        $isViewer = $user->roleInOrganization($orgId) === 'viewer';

        return AnalysisReport::where('organization_id', $orgId)
            ->when($isViewer, fn ($q) => $q->where(fn ($q) => $q->where('status', 'published')->orWhere('user_id', $user->id)))
            ->with('user:id,name')
            ->latest('updated_at')
            ->get(['id', 'organization_id', 'user_id', 'title', 'summary', 'status', 'blocks', 'is_shared', 'published_at', 'created_at', 'updated_at'])
            ->map(fn (AnalysisReport $r) => [
                'id' => $r->id,
                'title' => $r->title,
                'summary' => $r->summary,
                'status' => $r->status,
                'is_shared' => $r->is_shared,
                'chart_count' => count($r->chartIds()),
                'author' => $r->user?->only(['id', 'name']),
                'published_at' => $r->published_at,
                'created_at' => $r->created_at,
                'updated_at' => $r->updated_at,
            ]);
    }

    public function store(Request $request)
    {
        $this->authorize('create', AnalysisReport::class);

        $validated = $this->validateContent($request, $request->user()->current_organization_id, creating: true);

        $report = new AnalysisReport($validated);
        $report->forceFill([
            'organization_id' => $request->user()->current_organization_id,
            'user_id' => $request->user()->id,
            'status' => 'draft',
        ])->save();

        return response()->json($this->present($request, $report), Response::HTTP_CREATED);
    }

    public function show(Request $request, AnalysisReport $analysisReport)
    {
        $this->authorize('view', $analysisReport);

        return $this->present($request, $analysisReport);
    }

    public function update(Request $request, AnalysisReport $analysisReport)
    {
        $this->authorize('update', $analysisReport);

        $analysisReport->update($this->validateContent($request, $analysisReport->organization_id));

        return $this->present($request, $analysisReport->fresh());
    }

    public function publish(Request $request, AnalysisReport $analysisReport)
    {
        $this->authorize('update', $analysisReport);

        $analysisReport->forceFill(['status' => 'published', 'published_at' => $analysisReport->published_at ?? now()])->save();
        $this->auditLog->log($analysisReport->organization_id, $request->user()->id, 'report.published', "Published report \"{$analysisReport->title}\"", $analysisReport);

        return $this->present($request, $analysisReport);
    }

    public function unpublish(Request $request, AnalysisReport $analysisReport)
    {
        $this->authorize('update', $analysisReport);

        $analysisReport->forceFill(['status' => 'draft'])->save();

        return $this->present($request, $analysisReport);
    }

    public function share(Request $request, AnalysisReport $analysisReport)
    {
        $this->authorize('manage', $analysisReport);

        $org = $analysisReport->organization;
        if (! $analysisReport->is_shared && $org) {
            PlanGate::underLimit($org, 'share_links', $org->shareLinksUsed(), $request->user());
        }

        $analysisReport->forceFill([
            'share_token' => $analysisReport->share_token ?? Str::random(40),
            'is_shared' => true,
        ])->save();
        $this->auditLog->log($analysisReport->organization_id, $request->user()->id, 'report.shared', "Made report \"{$analysisReport->title}\" publicly accessible via link", $analysisReport);

        return $this->present($request, $analysisReport);
    }

    public function unshare(Request $request, AnalysisReport $analysisReport)
    {
        $this->authorize('manage', $analysisReport);

        $analysisReport->forceFill(['is_shared' => false])->save();
        $this->auditLog->log($analysisReport->organization_id, $request->user()->id, 'report.unshared', "Turned off public access to report \"{$analysisReport->title}\"", $analysisReport);

        return $this->present($request, $analysisReport);
    }

    public function destroy(Request $request, AnalysisReport $analysisReport)
    {
        $this->authorize('manage', $analysisReport);

        $this->auditLog->log($analysisReport->organization_id, $request->user()->id, 'report.deleted', "Deleted report \"{$analysisReport->title}\"", $analysisReport);
        $analysisReport->delete();

        return response()->json(status: Response::HTTP_NO_CONTENT);
    }

    /** Charts the analyst may place in a report: every chart on the workspace's dashboards. */
    public function chartOptions(Request $request)
    {
        $user = $request->user();

        return Dashboard::where('organization_id', $user->current_organization_id)
            ->with(['charts' => fn ($q) => $q->select('id', 'dashboard_id', 'title', 'type')])
            ->orderBy('name')
            ->get(['id', 'name', 'user_id', 'organization_id'])
            ->filter(fn (Dashboard $d) => $user->can('view', $d) && $d->charts->isNotEmpty())
            ->map(fn (Dashboard $d) => ['id' => $d->id, 'name' => $d->name, 'charts' => $d->charts->map->only(['id', 'title', 'type'])->values()])
            ->values();
    }

    /** A first draft written by AI from the real numbers behind the chosen charts. */
    public function aiDraft(Request $request)
    {
        $this->authorize('create', AnalysisReport::class);

        $validated = $request->validate([
            'title' => ['required', 'string', 'max:255'],
            'objective' => ['nullable', 'string', 'max:2000'],
            'chart_ids' => ['required', 'array', 'min:1', 'max:12'],
            'chart_ids.*' => ['integer'],
        ]);

        if (! $this->ai->isConfigured()) {
            return response()->json(['message' => __('AI is not configured yet — GEMINI_API_KEY is missing.')], Response::HTTP_UNPROCESSABLE_ENTITY);
        }

        $charts = $this->chartsIn($request->user()->current_organization_id, $validated['chart_ids'])
            ->filter(fn (Chart $c) => $request->user()->can('view', $c));
        if ($charts->isEmpty()) {
            throw ValidationException::withMessages(['chart_ids' => [__('Pick at least one chart for the AI to explain.')]]);
        }
        // Computing needs the whole dataset (its source and connection), not the light listing.
        $charts->load('dataset.dataSource');

        $forAnalysis = $charts->map(function (Chart $chart) use ($request) {
            try {
                $result = $this->chartData->run($chart->dataset, $chart->type, $chart->config ?? [], $chart->filters ?? [], $request->user());
            } catch (\Throwable) {
                $result = null;
            }

            return [
                'chart_id' => $chart->id,
                'chart_title' => $chart->title,
                'chart_type' => $chart->type,
                'chart_data' => $result ? ChartCondenser::condense($chart->type, $result) : 'Unable to compute.',
            ];
        })->values()->all();

        try {
            $draft = $this->ai->draftReport($validated['title'], $validated['objective'] ?? null, $forAnalysis);
        } catch (\Throwable $e) {
            report($e);

            return response()->json(['message' => __('AI did not return a response. Try again in a moment.')], Response::HTTP_UNPROCESSABLE_ENTITY);
        }

        return response()->json(['draft' => $draft]);
    }

    /* ---------------- public link ---------------- */

    public function publicShow(string $token)
    {
        $report = AnalysisReport::where('share_token', $token)->where('is_shared', true)->firstOrFail();

        return [
            'id' => $report->id,
            'title' => $report->title,
            'summary' => $report->summary,
            'blocks' => $report->blocks ?? [],
            'author' => $report->user?->name,
            'published_at' => $report->published_at,
            'updated_at' => $report->updated_at,
            'charts' => $this->chartsIn($report->organization_id, $report->chartIds())
                ->each(fn (Chart $c) => $c->makeHidden(['dashboard', 'note_updated_by']))->keyBy('id'),
            'branding' => $report->organization?->branding(),
        ];
    }

    public function publicChartData(string $token, Chart $chart)
    {
        $report = AnalysisReport::where('share_token', $token)->where('is_shared', true)->firstOrFail();

        abort_unless(in_array($chart->id, $report->chartIds(), true)
            && $chart->dashboard?->organization_id === $report->organization_id, Response::HTTP_NOT_FOUND);

        try {
            $data = $this->chartData->run($chart->dataset, $chart->type, $chart->config ?? [], $chart->filters ?? []);
        } catch (InvalidArgumentException $e) {
            throw ValidationException::withMessages(['config' => [$e->getMessage()]]);
        }

        return response()->json($data);
    }

    /* ---------------- helpers ---------------- */

    protected function present(Request $request, AnalysisReport $report): array
    {
        $user = $request->user();
        $canManage = $user->can('manage', $report);
        $charts = $this->chartsIn($report->organization_id, $report->chartIds())
            ->filter(fn (Chart $c) => $user->can('view', $c));

        return [
            'id' => $report->id,
            'title' => $report->title,
            'summary' => $report->summary,
            'status' => $report->status,
            'blocks' => $report->blocks ?? [],
            'is_shared' => $canManage ? $report->is_shared : null,
            'share_token' => $canManage && $report->is_shared ? $report->share_token : null,
            'author' => $report->user?->only(['id', 'name']),
            'published_at' => $report->published_at,
            'created_at' => $report->created_at,
            'updated_at' => $report->updated_at,
            'can_edit' => $user->can('update', $report),
            'can_manage' => $canManage,
            'charts' => $charts->keyBy('id'),
        ];
    }

    /** Charts with the given ids that sit on a dashboard of this workspace. */
    protected function chartsIn(int $organizationId, array $ids)
    {
        if (empty($ids)) {
            return collect();
        }

        return Chart::whereIn('id', $ids)
            ->whereHas('dashboard', fn ($q) => $q->where('organization_id', $organizationId))
            ->with(['dataset:id,name,columns', 'dashboard:id,name,organization_id,user_id'])
            ->get();
    }

    protected function validateContent(Request $request, int $organizationId, bool $creating = false): array
    {
        $validated = $request->validate([
            'title' => [$creating ? 'required' : 'sometimes', 'string', 'max:255'],
            'summary' => ['sometimes', 'nullable', 'string', 'max:5000'],
            'blocks' => ['sometimes', 'nullable', 'array', 'max:'.self::MAX_BLOCKS],
            'blocks.*.type' => ['required', Rule::in(AnalysisReport::BLOCK_TYPES)],
            'blocks.*.text' => ['nullable', 'string', 'max:20000'],
            'blocks.*.tone' => ['nullable', Rule::in(AnalysisReport::TONES)],
            'blocks.*.chart_id' => ['nullable', 'integer'],
            'blocks.*.caption' => ['nullable', 'string', 'max:1000'],
        ]);

        if (array_key_exists('blocks', $validated)) {
            $blocks = collect($validated['blocks'] ?? [])->map(fn (array $b) => match ($b['type']) {
                'chart' => ['type' => 'chart', 'chart_id' => (int) ($b['chart_id'] ?? 0), 'caption' => (string) ($b['caption'] ?? '')],
                'callout' => ['type' => 'callout', 'text' => (string) ($b['text'] ?? ''), 'tone' => $b['tone'] ?? 'insight'],
                default => ['type' => $b['type'], 'text' => (string) ($b['text'] ?? '')],
            })->values();

            // A report may only show charts from its own workspace. A chart deleted since it was
            // placed stays as a "no longer available" block rather than blocking the save.
            $wanted = $blocks->where('type', 'chart')->pluck('chart_id')->unique()->values()->all();
            $known = $this->chartsIn($organizationId, $wanted)->pluck('id')->all();
            $foreign = Chart::whereIn('id', array_diff($wanted, $known))->exists();
            if ($foreign) {
                throw ValidationException::withMessages(['blocks' => [__('A chart in this report is not available in this workspace.')]]);
            }

            $validated['blocks'] = $blocks->all();
        }

        return $validated;
    }
}
