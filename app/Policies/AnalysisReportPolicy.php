<?php

namespace App\Policies;

use App\Models\AnalysisReport;
use App\Models\User;

/**
 * Reports belong to a workspace. Its analysts, admins and owner write and read every report;
 * viewers read published ones. Deleting and public links: the author or an owner/admin.
 */
class AnalysisReportPolicy
{
    public function create(User $user): bool
    {
        return $user->canEditOrg($user->current_organization_id);
    }

    public function view(User $user, AnalysisReport $report): bool
    {
        $role = $user->roleInOrganization($report->organization_id);
        if ($role === null) {
            return false;
        }

        return $report->status === 'published' || $role !== 'viewer' || $report->user_id === $user->id;
    }

    public function update(User $user, AnalysisReport $report): bool
    {
        return $user->canEditOrg($report->organization_id);
    }

    public function manage(User $user, AnalysisReport $report): bool
    {
        return $report->user_id === $user->id
            || in_array($user->roleInOrganization($report->organization_id), ['owner', 'admin'], true);
    }
}
