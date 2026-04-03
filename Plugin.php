<?php

namespace Kanboard\Plugin\DhtmlGantt;

use Kanboard\Core\Plugin\Base;
use Kanboard\Core\Security\Role;
use Kanboard\Core\Translator;
use Kanboard\Plugin\DhtmlGantt\Formatter\ProjectGanttFormatter;
use Kanboard\Plugin\DhtmlGantt\Formatter\TaskGanttFormatter;

class Plugin extends Base
{
    public function initialize()
    {
        $pluginId = $this->getPluginId();

        $this->route->addRoute('dhtmlgantt/:project_id', 'TaskGanttController', 'show', $pluginId);
        $this->route->addRoute('dhtmlgantt/:project_id/sort/:sorting', 'TaskGanttController', 'show', $pluginId);
        $this->route->addRoute('project/:project_id/gantt', 'ProjectGanttController', 'show', $pluginId);
        $this->route->addRoute('project/:project_id/gantt/data', 'ProjectGanttController', 'tasks', $pluginId);
        $this->route->addRoute(
            '/project/:project_id/move_dependencies/:enabled',
            'TaskGanttController',
            'saveMoveDependenciesSetting',
            $pluginId
        );
        $this->route->addRoute('dhtmlgantt/:project_id/save', 'TaskGanttController', 'save', $pluginId);
        $this->route->addRoute('dhtmlgantt/:project_id/create', 'TaskGanttController', 'create', $pluginId);
        $this->route->addRoute('dhtmlgantt/:project_id/remove', 'TaskGanttController', 'remove', $pluginId);
        $this->route->addRoute('dhtmlgantt/:project_id/dependency/add',    'TaskGanttController', 'addDependency',    $pluginId);
        $this->route->addRoute('dhtmlgantt/:project_id/dependency/remove', 'TaskGanttController', 'removeDependency', $pluginId);
        $this->route->addRoute('dhtmlgantt/:project_id/dependency',        'TaskGanttController', 'dependency',       $pluginId);

        $this->projectAccessMap->add('ProjectGanttController', 'show',  Role::PROJECT_VIEWER);
        $this->projectAccessMap->add('ProjectGanttController', 'tasks', Role::PROJECT_VIEWER);

        $this->projectAccessMap->add('ProjectGanttController', 'update', Role::PROJECT_MEMBER);
        $this->projectAccessMap->add('ProjectGanttController', 'create', Role::PROJECT_MEMBER);
        $this->projectAccessMap->add('ProjectGanttController', 'remove', Role::PROJECT_MEMBER);

        $this->projectAccessMap->add('TaskGanttController', 'show', Role::PROJECT_VIEWER);
        $this->projectAccessMap->add('TaskGanttController', 'getData', Role::PROJECT_VIEWER);
        $this->projectAccessMap->add('TaskGanttController', 'getProjectMembers', Role::PROJECT_VIEWER);
        $this->projectAccessMap->add('TaskGanttController', 'getMilestones', Role::PROJECT_VIEWER);
        $this->projectAccessMap->add('TaskGanttController', 'save', Role::PROJECT_MEMBER);
        $this->projectAccessMap->add('TaskGanttController', 'create', Role::PROJECT_MEMBER);
        $this->projectAccessMap->add('TaskGanttController', 'remove', Role::PROJECT_MEMBER);
        $this->projectAccessMap->add('TaskGanttController', 'dependency', Role::PROJECT_MEMBER);
        $this->projectAccessMap->add('TaskGanttController', 'removeDependency', Role::PROJECT_MEMBER);
        $this->projectAccessMap->add('TaskGanttController', 'addDependency',    Role::PROJECT_MEMBER);
        $this->projectAccessMap->add('TaskGanttController', 'saveMoveDependenciesSetting', Role::PROJECT_MEMBER);

        $this->template->hook->attach('template:project-header:view-switcher', $pluginId.':project_header/views');
        $this->template->hook->attach('template:project:dropdown', $pluginId.':project/dropdown');
        $this->template->hook->attach('template:config:sidebar', $pluginId.':config/sidebar');

        $this->hook->on('template:layout:js',  array('template' => 'plugins/'.$pluginId.'/Assets/dhtmlxgantt.js'));
        $this->hook->on('template:layout:css', array('template' => 'plugins/'.$pluginId.'/Assets/dhtmlxgantt.css'));

        $this->hook->on('template:layout:js',  array('template' => 'plugins/'.$pluginId.'/Assets/dhtmlx-init.js'));

        $this->hook->on('template:layout:js',  array('template' => 'plugins/'.$pluginId.'/Assets/gantt-project.js'));
        $this->hook->on('template:layout:js',  array('template' => 'plugins/'.$pluginId.'/Assets/gantt-config.js'));
        $this->hook->on('template:layout:js',  array('template' => 'plugins/'.$pluginId.'/Assets/board-category-borders.js'));

        $this->hook->on('template:layout:css', array('template' => 'plugins/'.$pluginId.'/Assets/gantt-theme.css'));

        $this->hook->on('template:layout:css', array('template' => 'plugins/'.$pluginId.'/Assets/gantt-ui.css'));
        $this->hook->on('template:layout:css', array('template' => 'plugins/'.$pluginId.'/Assets/board-category-borders.css'));

        $this->hook->on('template:layout:css', array('template' => 'plugins/'.$pluginId.'/Assets/gantt-overrides.css'));

        $this->container['projectGanttFormatter'] = $this->container->factory(function ($c) {
            return new ProjectGanttFormatter($c);
        });

        $this->container['taskGanttFormatter'] = $this->container->factory(function ($c) {
            return new TaskGanttFormatter($c);
        });
    }

    public function onStartup()
    {
        Translator::load($this->languageModel->getCurrentLanguage(), __DIR__.'/Locale');
    }

    public function getPluginName()
    {
        return 'Hector Gantt';
    }

    public function getPluginDescription()
    {
        return t('Advanced Gantt charts with enterprise features powered by Hector Gantt (built on DHtmlX)');
    }

    public function getPluginAuthor()
    {
        return 'USCCS401 Team14';
    }

    public function getPluginVersion()
    {
        return '1.0.0';
    }

    public function getPluginHomepage()
    {
        return 'https://github.com/ProfessorEasley/Kanboard-Hector-Gantt-Plugin';
    }

    public function getCompatibleVersion()
    {
        return '>=1.2.3';
    }

    private function getPluginId(): string
    {
        return basename(__DIR__);
    }
}
