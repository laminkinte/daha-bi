<?php

namespace Tests\Feature;

use App\Models\Chart;
use App\Models\Dashboard;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

/** Analysts explain their analysis: written reports around live charts, and notes on charts. */
class AnalysisReportTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        Storage::fake();
        Mail::fake();
    }

    /** @return array{0: User, 1: string, 2: Chart} */
    protected function analystWithChart(string $name = 'Analyst'): array
    {
        [$user, $token] = $this->registerUser($name);

        $csv = UploadedFile::fake()->createWithContent('sales.csv', "region,revenue\nNorth,100\nSouth,250\nEast,175\n");
        $source = $this->asToken($token)->post('/api/data-sources', ['name' => 'Sales', 'type' => 'csv', 'file' => $csv], ['Accept' => 'application/json'])
            ->assertCreated()->json();
        $datasetId = $this->asToken($token)->getJson('/api/datasets')->json('0.id');
        $this->assertNotNull($datasetId, 'CSV upload should produce a dataset: '.json_encode($source));

        $dashboard = $this->asToken($token)->postJson('/api/dashboards', ['name' => 'Sales overview'])->assertCreated()->json('id');
        $chartId = $this->asToken($token)->postJson("/api/dashboards/{$dashboard}/charts", [
            'dataset_id' => $datasetId,
            'title' => 'Revenue by region',
            'type' => 'bar',
            'config' => ['x_field' => 'region', 'y_field' => 'revenue', 'agg' => 'sum'],
        ])->assertCreated()->json('id');

        return [$user, $token, Chart::findOrFail($chartId)];
    }

    public function test_an_analyst_writes_publishes_and_shares_a_report_with_live_charts(): void
    {
        [$user, $token, $chart] = $this->analystWithChart();

        $report = $this->asToken($token)->postJson('/api/analysis-reports', [
            'title' => 'Q3 sales review',
            'summary' => 'South leads revenue.',
            'blocks' => [
                ['type' => 'heading', 'text' => 'What the data shows'],
                ['type' => 'text', 'text' => "South brought in 250.\n\nNorth trails at 100."],
                ['type' => 'chart', 'chart_id' => $chart->id, 'caption' => 'South is the top region.'],
                ['type' => 'callout', 'text' => 'South is 2.5x North.', 'tone' => 'positive'],
            ],
        ])->assertCreated()
            ->assertJsonPath('status', 'draft')
            ->assertJsonPath('can_edit', true)
            ->assertJsonPath("charts.{$chart->id}.title", 'Revenue by region')
            ->json();

        $id = $report['id'];
        $this->asToken($token)->getJson('/api/analysis-reports')->assertOk()->assertJsonPath('0.chart_count', 1);

        $this->asToken($token)->postJson("/api/analysis-reports/{$id}/publish")->assertOk()->assertJsonPath('status', 'published');

        $shareToken = $this->asToken($token)->postJson("/api/analysis-reports/{$id}/share")->assertOk()->json('share_token');
        $this->assertNotEmpty($shareToken);

        // Anyone with the link reads it, and its charts compute live.
        $this->app['auth']->forgetGuards();
        $public = $this->withHeaders(['Authorization' => ''])->getJson("/api/public/reports/{$shareToken}")->assertOk();
        $public->assertJsonPath('title', 'Q3 sales review')->assertJsonPath('blocks.3.tone', 'positive');
        $this->assertArrayNotHasKey('share_token', $public->json());
        $data = $this->postJson("/api/public/reports/{$shareToken}/charts/{$chart->id}/data")->assertOk()->json();
        $this->assertContains('South', $data['labels']);

        // A chart not in the report can't be read through its link.
        $other = Chart::create(['dashboard_id' => $chart->dashboard_id, 'dataset_id' => $chart->dataset_id, 'title' => 'Hidden', 'type' => 'kpi', 'config' => ['y_field' => 'revenue', 'agg' => 'sum']]);
        $this->postJson("/api/public/reports/{$shareToken}/charts/{$other->id}/data")->assertNotFound();

        // Turning the link off closes it.
        $this->asToken($token)->deleteJson("/api/analysis-reports/{$id}/share")->assertOk();
        $this->getJson("/api/public/reports/{$shareToken}")->assertNotFound();
    }

    public function test_a_report_exports_to_excel_with_its_write_up_and_chart_data(): void
    {
        [, $token, $chart] = $this->analystWithChart();
        $id = $this->asToken($token)->postJson('/api/analysis-reports', [
            'title' => 'Q3 sales review',
            'summary' => 'South **leads** revenue.',
            'blocks' => [
                ['type' => 'heading', 'text' => 'Unfilled section'],
                ['type' => 'text', 'text' => ''],
                ['type' => 'heading', 'text' => 'What the data shows'],
                ['type' => 'chart', 'chart_id' => $chart->id, 'caption' => 'South is the top region.'],
                ['type' => 'callout', 'text' => 'South is 2.5x North.', 'tone' => 'positive'],
            ],
        ])->json('id');

        $response = $this->asToken($token)->get("/api/analysis-reports/{$id}/export/excel")->assertOk();
        $this->assertStringContainsString('spreadsheetml', $response->headers->get('Content-Type'));

        $path = tempnam(sys_get_temp_dir(), 'rpt').'.xlsx';
        file_put_contents($path, $response->streamedContent());
        $book = \PhpOffice\PhpSpreadsheet\IOFactory::load($path);
        @unlink($path);

        $this->assertSame(['Report', 'Revenue by region'], $book->getSheetNames());
        $text = collect($book->getSheet(0)->toArray())->flatten()->filter()->implode("\n");
        $this->assertStringContainsString('Q3 sales review', $text);
        $this->assertStringContainsString('South leads revenue.', $text);
        $this->assertStringContainsString('Good news: South is 2.5x North.', $text);
        $this->assertStringContainsString('South is the top region.', $text);
        $this->assertStringNotContainsString('Unfilled section', $text);
        $data = collect($book->getSheet(1)->toArray())->flatten()->all();
        $this->assertContains('South', $data);
        $this->assertContains(250, array_map(fn ($v) => is_numeric($v) ? (int) $v : $v, $data));

        // Another workspace can't export it.
        [, $other] = $this->registerUser('Other');
        $this->asToken($other)->get("/api/analysis-reports/{$id}/export/excel")->assertForbidden();
    }

    public function test_reports_stay_inside_their_workspace(): void
    {
        [, $tokenA, $chartA] = $this->analystWithChart('Alpha');
        [, $tokenB] = $this->registerUser('Bravo');

        // Another company's chart can't be pulled into a report.
        $this->asToken($tokenB)->postJson('/api/analysis-reports', [
            'title' => 'Snooping',
            'blocks' => [['type' => 'chart', 'chart_id' => $chartA->id]],
        ])->assertUnprocessable()->assertJsonValidationErrors('blocks');

        $id = $this->asToken($tokenA)->postJson('/api/analysis-reports', ['title' => 'Private'])->assertCreated()->json('id');
        $this->asToken($tokenB)->getJson("/api/analysis-reports/{$id}")->assertForbidden();
        $this->asToken($tokenB)->putJson("/api/analysis-reports/{$id}", ['title' => 'Mine now'])->assertForbidden();
        $this->asToken($tokenB)->getJson('/api/analysis-reports')->assertOk()->assertJsonCount(0);
        $this->asToken($tokenB)->getJson('/api/analysis-reports/chart-options')->assertOk()->assertJsonCount(0);
        $this->asToken($tokenA)->getJson('/api/analysis-reports/chart-options')->assertOk()->assertJsonPath('0.charts.0.id', $chartA->id);
    }

    public function test_viewers_read_published_reports_but_not_drafts(): void
    {
        [$owner, $token, $chart] = $this->analystWithChart('Owner');
        [$viewer, $viewerToken] = $this->registerUser('Viewer');
        $owner->currentOrganization->members()->attach($viewer->id, ['role' => 'viewer']);
        $viewer->forceFill(['current_organization_id' => $owner->current_organization_id])->save();

        $draft = $this->asToken($token)->postJson('/api/analysis-reports', ['title' => 'Draft'])->json('id');
        $published = $this->asToken($token)->postJson('/api/analysis-reports', ['title' => 'Final', 'blocks' => [['type' => 'chart', 'chart_id' => $chart->id]]])->json('id');
        $this->asToken($token)->postJson("/api/analysis-reports/{$published}/publish")->assertOk();

        $this->asToken($viewerToken)->getJson('/api/analysis-reports')->assertOk()->assertJsonCount(1)->assertJsonPath('0.title', 'Final');
        $this->asToken($viewerToken)->getJson("/api/analysis-reports/{$draft}")->assertForbidden();
        $this->asToken($viewerToken)->getJson("/api/analysis-reports/{$published}")->assertOk()
            ->assertJsonPath('can_edit', false)
            ->assertJsonPath('is_shared', null);
        $this->asToken($viewerToken)->putJson("/api/analysis-reports/{$published}", ['title' => 'Edited'])->assertForbidden();
        $this->asToken($viewerToken)->postJson('/api/analysis-reports', ['title' => 'New'])->assertForbidden();
    }

    public function test_ai_drafts_a_report_from_the_real_chart_numbers(): void
    {
        config(['services.gemini.key' => 'test-key', 'services.gemini.model' => 'gemini-test']);
        [, $token, $chart] = $this->analystWithChart();

        Http::fake(['*' => Http::response(['candidates' => [['content' => ['parts' => [['text' => json_encode([
            'summary' => 'South leads with 250.',
            'sections' => [['heading' => 'What the data shows', 'body' => 'South is ahead.']],
            'key_findings' => ['South: 250'],
            'recommendations' => ['Invest in North'],
            'chart_captions' => [['chart_id' => $chart->id, 'caption' => 'South tops the chart.']],
        ])]]]]]])]);

        $this->asToken($token)->postJson('/api/analysis-reports/ai-draft', ['title' => 'Q3', 'chart_ids' => [$chart->id]])
            ->assertOk()
            ->assertJsonPath('draft.summary', 'South leads with 250.')
            ->assertJsonPath('draft.chart_captions.0.chart_id', $chart->id);

        Http::assertSent(fn ($request) => str_contains(json_encode($request->data()), 'South') && str_contains(json_encode($request->data()), '250'));
    }

    public function test_an_analyst_note_explains_a_chart_to_everyone_on_the_dashboard(): void
    {
        [$user, $token, $chart] = $this->analystWithChart();

        $this->asToken($token)->putJson("/api/charts/{$chart->id}", ['note' => '  South leads because of the new store.  '])
            ->assertOk()
            ->assertJsonPath('note', 'South leads because of the new store.')
            ->assertJsonPath('note_author.name', $user->name);

        $this->asToken($token)->getJson("/api/dashboards/{$chart->dashboard_id}")
            ->assertJsonPath('charts.0.note', 'South leads because of the new store.');

        // Duplicating keeps the explanation.
        $this->asToken($token)->postJson("/api/charts/{$chart->id}/duplicate")->assertCreated()
            ->assertJsonPath('note', 'South leads because of the new store.');

        // A viewer reads it but can't change it.
        [$viewer, $viewerToken] = $this->registerUser('Viewer');
        $user->currentOrganization->members()->attach($viewer->id, ['role' => 'viewer']);
        $this->asToken($viewerToken)->putJson("/api/charts/{$chart->id}", ['note' => 'Hacked'])->assertForbidden();

        // Clearing it removes it.
        $this->asToken($token)->putJson("/api/charts/{$chart->id}", ['note' => ''])->assertOk()->assertJsonPath('note', null);
        $this->assertSame(1, Dashboard::count());
    }
}
