<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Analysts explain their work: a written report (sections, live charts, callouts) and a short
 * note on any chart, shown to everyone who opens the dashboard.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('analysis_reports', function (Blueprint $table) {
            $table->id();
            $table->foreignId('organization_id')->constrained()->cascadeOnDelete();
            $table->foreignId('user_id')->constrained()->cascadeOnDelete();
            $table->string('title');
            $table->text('summary')->nullable();
            $table->string('status', 16)->default('draft');
            $table->json('blocks')->nullable();
            $table->string('share_token', 64)->nullable()->unique();
            $table->boolean('is_shared')->default(false);
            $table->timestamp('published_at')->nullable();
            $table->timestamps();

            $table->index(['organization_id', 'updated_at']);
        });

        Schema::table('charts', function (Blueprint $table) {
            $table->text('note')->nullable()->after('position');
            $table->foreignId('note_updated_by')->nullable()->after('note')->constrained('users')->nullOnDelete();
            $table->timestamp('note_updated_at')->nullable()->after('note_updated_by');
        });
    }

    public function down(): void
    {
        Schema::table('charts', function (Blueprint $table) {
            $table->dropConstrainedForeignId('note_updated_by');
            $table->dropColumn(['note', 'note_updated_at']);
        });
        Schema::dropIfExists('analysis_reports');
    }
};
