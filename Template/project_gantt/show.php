<?php $pluginId = basename(dirname(__DIR__, 2)); ?>
<div class="page-header">
    <h2><?= t('Hector Gantt chart for "%s"', $this->text->e($project['name'])) ?></h2>
    <ul>
        <li>
            <?= $this->modal->large('plus', t('Add task'), 'TaskCreationController', 'show', array('project_id' => $project['id'])) ?>
        </li>
        <li>
            <i class="fa fa-cog fa-fw"></i>
            <?= $this->url->link(t('Project settings'), 'ProjectViewController', 'show', array('project_id' => $project['id'])) ?>
        </li>
    </ul>
</div>

<div class="gantt-project-overview">
    <div class="gantt-project-info">
        <h3><?= t('Project Overview') ?></h3>
        <div class="gantt-project-stats">
            <div class="gantt-stat-card">
                <div class="gantt-stat-number" id="total-tasks">0</div>
                <div class="gantt-stat-label"><?= t('Total Tasks') ?></div>
            </div>
            <div class="gantt-stat-card">
                <div class="gantt-stat-number" id="completed-tasks">0</div>
                <div class="gantt-stat-label"><?= t('Completed') ?></div>
            </div>
            <div class="gantt-stat-card">
                <div class="gantt-stat-number" id="progress-tasks">0</div>
                <div class="gantt-stat-label"><?= t('In Progress') ?></div>
            </div>
            <div class="gantt-stat-card">
                <div class="gantt-stat-number" id="overdue-tasks">0</div>
                <div class="gantt-stat-label"><?= t('Overdue') ?></div>
            </div>
        </div>
    </div>
    
    <div class="gantt-project-actions">
        <button id="load-gantt-view" class="btn btn-blue">
            <i class="fa fa-sliders"></i> <?= t('View Gantt Chart') ?>
        </button>
    </div>
</div>

<!-- The actual Gantt container -->
<div id="dhtmlx-gantt-container"
     class="dhtmlx-project-gantt-container"
     data-gantt-url="<?= $this->url->to('ProjectGanttController', 'tasks', array('project_id' => $project['id']), false, '', $pluginId) ?>">
</div>




