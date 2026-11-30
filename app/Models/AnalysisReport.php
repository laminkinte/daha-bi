<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * An analyst's written explanation of their work: an ordered list of blocks (headings, text,
 * callouts and live charts from the workspace's dashboards).
 *
 * Block shapes: {type: heading|text, text}, {type: callout, text, tone: insight|positive|risk},
 * {type: chart, chart_id, caption?}.
 */
class AnalysisReport extends Model
{
    public const BLOCK_TYPES = ['heading', 'text', 'callout', 'chart'];

    public const TONES = ['insight', 'positive', 'risk'];

    protected $fillable = ['title', 'summary', 'blocks'];

    protected $hidden = ['share_token'];

    protected function casts(): array
    {
        return [
            'blocks' => 'array',
            'is_shared' => 'boolean',
            'published_at' => 'datetime',
        ];
    }

    public function organization(): BelongsTo
    {
        return $this->belongsTo(Organization::class);
    }

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    /** @return int[] the charts this report shows, in order. */
    public function chartIds(): array
    {
        return collect($this->blocks ?? [])
            ->where('type', 'chart')
            ->pluck('chart_id')
            ->map(fn ($id) => (int) $id)
            ->unique()->values()->all();
    }
}
