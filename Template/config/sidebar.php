<?php $pluginId = basename(dirname(__DIR__, 2)); ?>
<li <?= $this->app->checkMenuSelection('ConfigController') ?>>
    <?= $this->url->link(t('Hector Gantt'), 'ConfigController', 'show', array('plugin' => $pluginId)) ?>
</li>
