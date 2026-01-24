<?php $pluginId = basename(dirname(__DIR__, 2)); ?>
<li>
    <i class="fa fa-sliders fa-fw"></i>
    <?= $this->url->link(t('Hector Gantt chart'), 'TaskGanttController', 'show', array('project_id' => $project['id'], 'plugin' => $pluginId)) ?>
</li>
