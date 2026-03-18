<?php
/**
 * Task Gantt main template
 *
 * KB_Init_Core
 *   - Renders the project header and injects the main Gantt container
 *     with all required data attributes for `dhtmlx-init.js`.
 *
 * KB_Zoom_And_Views
 *   - Provides the Day/Week/Month view buttons that JS hooks onto.
 *
 * KB_Workload_Busyness
 *   - Contains the markup for the workload panel displayed alongside
 *     the chart.
 *
 * KB_DarkMode_Styling
 *   - Hosts legend and toolbar markup whose appearance is adjusted by
 *     CSS in `gantt-theme.css` / `gantt-overrides.css`.
 *
 * KB_Interactive_Schedule
 *   - Toolbar buttons and settings dropdown that connect to toggles
 *     in the JS (move dependencies, busyness borders).
 *
 * See KB_COMMENT_TABLE.md for a full description of the KB_* tags
 * used across this plugin.
 */

$pluginId = basename(dirname(__DIR__, 2));
$labels = array(
    'unassigned' => t('Unassigned'),
    'no_sprint' => t('No Sprint'),
    'new_sprint' => t('New Sprint'),
);
?>

<section id="main" class="dhtmlx-gantt-page">
    <?= $this->projectHeader->render($project, 'TaskGanttController', 'show', false, $pluginId) ?>

    <?php
        // read current sorting and group selection passed from controller
        $sorting = isset($sorting) ? $sorting : $this->request->getStringParam('sorting', 'board');
        $cur     = isset($groupBy) && $groupBy !== '' ? $groupBy : 'none';
    ?>
    
    <div class="menu-inline dhtmlx-menu-inline">
        <ul>
            <!-- Sort by position -->
            <li <?= $sorting === 'board' ? 'class="active"' : '' ?>>
                <?= $this->url->icon(
                    'sort-numeric-asc',
                    t('Sort by position'),
                    'TaskGanttController',
                    'show',
                    array(
                        'project_id' => $project['id'],
                        'sorting'    => 'board',
                        'plugin'     => $pluginId,
                        'group_by'   => $cur
                    )
                ) ?>
            </li>

            <!-- Sort by date -->
            <li <?= $sorting === 'date' ? 'class="active"' : '' ?>>
                <?= $this->url->icon(
                    'sort-amount-asc',
                    t('Sort by date'),
                    'TaskGanttController',
                    'show',
                    array(
                        'project_id' => $project['id'],
                        'sorting'    => 'date',
                        'plugin'     => $pluginId,
                        'group_by'   => $cur
                    )
                ) ?>
            </li>

            <!-- View buttons (handled by external JS) -->
            <li><button type="button" class="btn btn-dhtmlx-view" data-view="Day">Day</button></li>
            <li><button type="button" class="btn btn-dhtmlx-view active" data-view="Week">Week</button></li>
            <li><button type="button" class="btn btn-dhtmlx-view" data-view="Month">Month</button></li>
        </ul>
    </div>

    <div class="dhtmlx-gantt-container">
        <!-- DHtmlX Gantt Toolbar -->
        <div class="dhtmlx-gantt-toolbar">
            <button id="dhtmlx-add-task" class="btn btn-blue" data-dhtmlx-add-task="1" title="<?= t('Add Task') ?>">
                <i class="fa fa-plus"></i> <?= t('Add Task') ?>
            </button>

            <!-- Group by dropdown -->
            <div class="dhtmlx-group-by">
                <i class="fa fa-users"></i>
                <span class="dhtmlx-group-label"><?= t('Group by') ?>:</span>
                <select id="dhtmlx-group-by" class="btn dhtmlx-group-select">
                    <option value="none"><?= t('None') ?></option>
                    <option value="assignee"><?= t('Assignee') ?></option>
                    <option value="group"><?= t('Category') ?></option>
                    <option value="sprint"><?= t('Sprint') ?></option>
                </select>
            </div>

            <!-- Toggle Workload View -->
            <button id="dhtmlx-toggle-resources" class="btn" title="<?= t('Toggle Workload View') ?>">
                <i class="fa fa-bar-chart"></i> <?= t('Workload View') ?>
            </button>

            <!-- Settings Dropdown -->
            <div class="dhtmlx-settings-dropdown">
                <button id="dhtmlx-settings-btn" class="btn" title="<?= t('View Settings') ?>">
                    <i class="fa fa-cog"></i> <?= t('Settings') ?>
                </button>
                <div id="dhtmlx-settings-menu" class="dhtmlx-settings-menu">
                    <label class="dhtmlx-settings-item">
                        <input type="checkbox" id="move-dependencies-toggle">
                        <span><?= t('Move dependencies with task') ?></span>
                    </label>
                    <label class="dhtmlx-settings-item">
                        <input type="checkbox" id="show-busyness-toggle" checked>
                        <span><?= t('Show busyness borders') ?></span>
                    </label>
                    <label class="dhtmlx-settings-item">
                        <input type="checkbox" id="include-unassigned-toggle" checked>
                        <span><?= t('Count unassigned tasks') ?></span>
                    </label>
                    <label class="dhtmlx-settings-item">
                        <input type="checkbox" id="workload-effort-toggle">
                        <span><?= t('Use effort-based capacity (hours)') ?></span>
                    </label>
                </div>
            </div>

            <div class="dhtmlx-toolbar-separator"></div>

            <button id="dhtmlx-zoom-in" class="btn" title="<?= t('Zoom In') ?>">
                <i class="fa fa-search-plus"></i>
            </button>

            <button id="dhtmlx-zoom-out" class="btn" title="<?= t('Zoom Out') ?>">
                <i class="fa fa-search-minus"></i>
            </button>

            <button id="dhtmlx-today" class="btn" title="<?= t('Go to Today') ?>" aria-label="<?= t('Go to Today') ?>">
                <i class="fa fa-calendar"></i>
            </button>

            <div class="dhtmlx-toolbar-separator"></div>

            <button id="dhtmlx-expand-toggle" class="btn" title="<?= t('Expand All') ?>" data-state="collapsed">
                <i class="fa fa-expand"></i>
            </button>

            <div class="dhtmlx-toolbar-separator"></div>

            <button id="dhtmlx-dark-mode-toggle" class="btn" title="<?= t('Toggle Dark Mode') ?>">
                <i class="fa fa-moon-o"></i>
            </button>

            <div class="dhtmlx-task-search dhtmlx-task-search--toolbar" role="search">
                <span class="dhtmlx-task-search-icon" aria-hidden="true">
                    <i class="fa fa-search"></i>
                </span>
                <input
                    type="search"
                    id="dhtmlx-task-table-search"
                    class="dhtmlx-task-search-input"
                    placeholder="<?= t('Search tasks...') ?>"
                    aria-label="<?= t('Search tasks') ?>">
            </div>
        </div>

        <!-- Gantt Chart -->
        <div id="dhtmlx-gantt-chart"
             class="dhtmlx-gantt-chart"
             data-project-id="<?= $project['id'] ?>"
             data-group-by="<?= $cur ?>" 
             data-tasks='<?= htmlspecialchars(json_encode($tasks), ENT_QUOTES, 'UTF-8') ?>'
             data-update-url="<?= $this->url->href('TaskGanttController', 'save', array('project_id' => $project['id'], 'plugin' => $pluginId)) ?>"
             data-create-url="<?= $this->url->href('TaskGanttController', 'create', array('project_id' => $project['id'], 'plugin' => $pluginId)) ?>"
             data-remove-url="<?= $this->url->href('TaskGanttController', 'remove', array('project_id' => $project['id'], 'plugin' => $pluginId)) ?>"
             data-create-link-url="<?= $this->url->href('TaskGanttController', 'dependency', array('project_id' => $project['id'], 'plugin' => $pluginId)) ?>"
             data-remove-link-url="<?= $this->url->href('TaskGanttController', 'removeDependency', array('project_id' => $project['id'], 'plugin' => $pluginId)) ?>"
             data-get-data-url="<?= $this->url->href('TaskGanttController', 'getData', array('project_id' => $project['id'], 'plugin' => $pluginId)) ?>"
             data-project-members-url="<?= $this->url->href('TaskGanttController', 'getProjectMembers', array('project_id' => $project['id'], 'plugin' => $pluginId)) ?>"
             data-task-view-url-template="<?= $this->url->href('TaskViewController', 'show', array('project_id' => $project['id'], 'task_id' => '__TASK_ID__')) ?>"
             data-i18n='<?= htmlspecialchars(json_encode($labels), ENT_QUOTES, 'UTF-8') ?>'>
        </div>

        <!-- Task Information Panel -->
        <div class="dhtmlx-gantt-info">
            <div class="dhtmlx-info-section dhtmlx-info-section--legend">
                <?php
                // Display categories with their actual Kanboard colors
                $groups = $groups ?? [];
                $categoryCount = count($groups);
                ?>
                <details class="dhtmlx-legend-panel">
                    <summary class="dhtmlx-legend-summary">
                        <span class="dhtmlx-legend-summary-title"><?= t('Legend') ?></span>
                        <span class="dhtmlx-legend-summary-chips">
                            <span class="dhtmlx-legend-summary-chip">
                                <span class="dhtmlx-legend-color dhtmlx-legend-color--milestone"></span>
                                <span class="dhtmlx-legend-label"><?= t('Milestone') ?></span>
                            </span>
                            <span class="dhtmlx-legend-summary-chip">
                                <span class="dhtmlx-legend-color dhtmlx-legend-color--sprint"></span>
                                <span class="dhtmlx-legend-label"><?= t('Sprint') ?></span>
                            </span>
                            <span class="dhtmlx-legend-summary-chip">
                                <span class="dhtmlx-legend-color dhtmlx-legend-color--category"></span>
                                <span class="dhtmlx-legend-label"><?= t('Task Categories:') ?> <?= $categoryCount ?></span>
                            </span>
                        </span>
                    </summary>

                    <div class="dhtmlx-legend-details">
                        <div class="dhtmlx-legend-group">
                            <strong class="dhtmlx-legend-title">
                                <?= t('Task Types:') ?>
                            </strong>
                            <div class="dhtmlx-legend dhtmlx-legend--inline">
                                <div class="dhtmlx-legend-item">
                                    <span class="dhtmlx-legend-color dhtmlx-legend-color--milestone"></span>
                                    <span class="dhtmlx-legend-label"><?= t('Milestone') ?></span>
                                </div>
                                <div class="dhtmlx-legend-item">
                                    <span class="dhtmlx-legend-color dhtmlx-legend-color--sprint"></span>
                                    <span class="dhtmlx-legend-label"><?= t('Sprint') ?></span>
                                </div>
                            </div>
                        </div>

                        <div class="dhtmlx-legend-group">
                            <strong class="dhtmlx-legend-title">
                                <?= t('Task Categories:') ?>
                            </strong>
                            <?php if (!empty($groups)): ?>
                                <div class="dhtmlx-legend dhtmlx-legend--inline dhtmlx-legend--categories">
                                    <?php foreach ($groups as $category): ?>
                                        <?php
                                        // Use actual Kanboard category color (passed from controller)
                                        $categoryColor = isset($category['color']) && !empty($category['color']) ? $category['color'] : '#bdc3c7';
                                        ?>
                                        <div class="dhtmlx-legend-item">
                                            <span class="dhtmlx-legend-color dhtmlx-legend-color--category"
                                                  data-color="<?= $this->text->e($categoryColor) ?>">
                                            </span>
                                            <span class="dhtmlx-legend-label"><?= $this->text->e($category['name']) ?></span>
                                        </div>
                                    <?php endforeach; ?>
                                </div>
                            <?php else: ?>
                                <div class="dhtmlx-legend-empty">
                                    ℹ️ <?= t('No categories used in this project.') ?>
                                </div>
                            <?php endif; ?>
                        </div>
                    </div>
                </details>
            </div>
        </div>

        <!-- Custom Workload Panel (hidden by default) -->
        <div id="workload-panel" class="workload-panel hidden">
            <div id="workload-panel-resizer" class="workload-panel-resizer" title="<?= t('Resize Workload Panel') ?>" aria-hidden="true"></div>
            <div class="workload-header">
                <h4 id="workload-panel-title"><?= t('Tasks per Person - Workload Summary') ?></h4>
                <div class="workload-threshold-legend" data-workload-filter-group>
                    <button type="button" class="workload-threshold-item" data-workload-filter="workload-available" aria-pressed="false">
                        <span class="workload-badge workload-available">0-2</span>
                        <span><?= t('Available') ?></span>
                    </button>
                    <button type="button" class="workload-threshold-item" data-workload-filter="workload-busy" aria-pressed="false">
                        <span class="workload-badge workload-busy">3-5</span>
                        <span><?= t('Busy') ?></span>
                    </button>
                    <button type="button" class="workload-threshold-item" data-workload-filter="workload-overloaded" aria-pressed="false">
                        <span class="workload-badge workload-overloaded">6+</span>
                        <span><?= t('Overloaded') ?></span>
                    </button>
                </div>
            </div>
            <div id="workload-content" class="workload-content">
                <p class="workload-loading"><?= t('Loading workload data...') ?></p>
            </div>
        </div>

    </div>
</section>


