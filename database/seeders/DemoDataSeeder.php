<?php

namespace Database\Seeders;

use App\Models\Chart;
use App\Models\Dashboard;
use App\Models\DataSource;
use App\Models\Dataset;
use App\Models\Organization;
use App\Models\User;
use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\DB;

class DemoDataSeeder extends Seeder
{
    public function run(): void
    {
        // Mirrors AuthController::register: every user belongs to an organization, and
        // users.current_organization_id / data_sources.organization_id / dashboards.organization_id
        // are NOT NULL, so the organization has to exist first.
        $user = User::where('email', 'demo@daha.bi')->first();

        if (! $user) {
            $organization = new Organization(['name' => 'Demo User (Personal)']);
            $organization->forceFill(['account_type' => 'personal'])->save();

            $user = new User();
            $user->forceFill([
                'name' => 'Demo User',
                'email' => 'demo@daha.bi',
                'password' => 'password',
                'current_organization_id' => $organization->id,
            ])->save();

            $organization->members()->attach($user->id, ['role' => 'owner']);
        }

        $organizationId = $user->current_organization_id;

        $dataSource = DataSource::forceCreate([
            'organization_id' => $organizationId,
            'user_id' => $user->id,
            'name' => 'Regional Sales (Demo)',
            'type' => 'csv',
            'status' => 'ready',
            'config' => ['seeded' => true],
            'last_synced_at' => now(),
        ]);

        $columns = ['region', 'product', 'units', 'revenue', 'month'];

        $dataset = Dataset::create([
            'data_source_id' => $dataSource->id,
            'name' => 'regional_sales',
            'columns' => collect($columns)->map(fn ($name) => ['name' => $name, 'label' => $name])->all(),
            'row_count' => 0,
        ]);

        $regions = ['Lagos', 'Nairobi', 'Accra', 'Kampala', 'Kigali', 'Dakar'];
        $products = ['Airtime Bundle', 'Data Plan', 'POS Terminal', 'Mobile Wallet Top-up'];
        $months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun'];

        $rows = [];
        foreach ($regions as $region) {
            foreach ($products as $product) {
                foreach ($months as $month) {
                    $units = random_int(20, 400);
                    $revenue = $units * random_int(5, 40);

                    $rows[] = [
                        'dataset_id' => $dataset->id,
                        'data' => json_encode([
                            'region' => $region,
                            'product' => $product,
                            'units' => $units,
                            'revenue' => $revenue,
                            'month' => $month,
                        ]),
                        'created_at' => now(),
                        'updated_at' => now(),
                    ];
                }
            }
        }

        foreach (array_chunk($rows, 500) as $chunk) {
            DB::table('dataset_rows')->insert($chunk);
        }

        $dataset->update(['row_count' => count($rows)]);

        $dashboard = Dashboard::forceCreate([
            'organization_id' => $organizationId,
            'user_id' => $user->id,
            'name' => 'Regional Sales Overview',
            'description' => 'Demo dashboard seeded with sample African-market sales data.',
        ]);

        Chart::create([
            'dashboard_id' => $dashboard->id,
            'dataset_id' => $dataset->id,
            'title' => 'Revenue by Region',
            'type' => 'bar',
            'config' => ['x_field' => 'region', 'y_field' => 'revenue', 'agg' => 'sum'],
            'position' => ['x' => 0, 'y' => 0, 'w' => 6, 'h' => 4],
        ]);

        Chart::create([
            'dashboard_id' => $dashboard->id,
            'dataset_id' => $dataset->id,
            'title' => 'Units Sold by Product',
            'type' => 'pie',
            'config' => ['x_field' => 'product', 'y_field' => 'units', 'agg' => 'sum'],
            'position' => ['x' => 6, 'y' => 0, 'w' => 6, 'h' => 4],
        ]);

        Chart::create([
            'dashboard_id' => $dashboard->id,
            'dataset_id' => $dataset->id,
            'title' => 'Total Revenue',
            'type' => 'kpi',
            'config' => ['y_field' => 'revenue', 'agg' => 'sum'],
            'position' => ['x' => 0, 'y' => 4, 'w' => 3, 'h' => 2],
        ]);

        Chart::create([
            'dashboard_id' => $dashboard->id,
            'dataset_id' => $dataset->id,
            'title' => 'Revenue Trend by Month',
            'type' => 'line',
            'config' => ['x_field' => 'month', 'y_field' => 'revenue', 'agg' => 'sum'],
            'position' => ['x' => 3, 'y' => 4, 'w' => 9, 'h' => 4],
        ]);

        Chart::create([
            'dashboard_id' => $dashboard->id,
            'dataset_id' => $dataset->id,
            'title' => 'All Records',
            'type' => 'table',
            'config' => [],
            'position' => ['x' => 0, 'y' => 8, 'w' => 12, 'h' => 4],
        ]);
    }
}
