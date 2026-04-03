<?php

namespace Kanboard\Plugin\DhtmlGantt\Controller;

use Kanboard\Controller\BaseController;
use Kanboard\Filter\TaskProjectFilter;
use Kanboard\Model\TaskModel;

/**
 * Tasks Gantt Controller
 *
 * KB_Backend_Controller
 *   - Handles all HTTP endpoints for the task-level Gantt: initial
 *     page render, JSON data feed (`getData`), saves, creates, and
 *     dependency add/remove actions.
 *
 * KB_Sprints_Logic
 *   - Persists sprint metadata, sprint child relationships, and sprint
 *     progress back into Kanboard.
 *
 * KB_Task_Types
 *   - Ensures task_type and is_milestone metadata are saved alongside
 *     the main task record.
 *
 * KB_Task_Dependencies
 *   - Server-side parts of dependency management (link add/remove).
 *
 * See KB_COMMENT_TABLE.md for a full description of the KB_* tags used
 * across this plugin.
 *
 * @package  Kanboard\Plugin\DhtmlGantt\Controller
 * @author   Your Development Team
 * @property \Kanboard\Plugin\DhtmlGantt\Formatter\TaskGanttFormatter $taskGanttFormatter
 */
class TaskGanttController extends BaseController
{
    private $linkIdCache = [];

    // ===== KB_Backend_Controller: Main Gantt view endpoint =====
    /**
     * Show Gantt chart for one project
     */
    public function show()
    {
        $project = $this->getProject();
        $this->migrateProjectNormalPriorityToMedium((int) $project['id']);

        if (isset($_GET['search'])) {
            $search = $this->helper->projectHeader->getSearchQuery($project);
            $search = $this->enhanceSearchQuery($search);
        } else {
            $search = $this->getDefaultSearchQuery();
            if ($search !== '') {
                $search = $this->enhanceSearchQuery($search);
            }
        }

        $sorting = $this->request->getStringParam('sorting', '');

        // NEW: read dropdown selection (none|group|assignee|sprint)
        $groupBy = $this->request->getStringParam('group_by', 'none');

        // tell the formatter what to do
        if (method_exists($this->taskGanttFormatter, 'setGroupBy')) {
            $this->taskGanttFormatter->setGroupBy($groupBy);
        }        

        $filter = $this->taskLexer->build($search)->withFilter(new TaskProjectFilter($project['id']));

        if ($sorting === '') {
            $sorting = $this->configModel->get('dhtmlgantt_task_sort', 'board');
        }

        if ($sorting === 'date') {
            $filter->getQuery()->asc(TaskModel::TABLE.'.date_started')->asc(TaskModel::TABLE.'.date_due');
        } else {
            $filter->getQuery()->asc('column_position')->asc(TaskModel::TABLE.'.position');
        }

        // NEW: move-dependencies preference (unchanged)
        $moveDepsEnabled = $this->projectMetadataModel->get($project['id'], 'move_dependencies_enabled', true);

        // (Optional) if your formatter needs the project context:
        if (method_exists($this->taskGanttFormatter, 'setProject')) {
            $this->taskGanttFormatter->setProject($project);
        }

        // ✅ Get only groups used in this project (not all groups in the system)
        $groups = $this->getProjectGroups($project['id']);

        $pluginId = $this->getPluginId();
        $this->response->html($this->helper->layout->app(
            $pluginId.':task_gantt/show',
            array(
                'project'          => $project,
                'title'            => $project['name'],
                'description'      => $this->helper->projectHeader->getDescription($project),
                'sorting'          => $sorting,
                'tasks'            => $filter->format($this->taskGanttFormatter),
                'moveDepsEnabled'  => $moveDepsEnabled,
                'groupBy'          => $groupBy, // NEW (optional—your template can also read from request)
                'groups'           => $groups,  // All groups for legend
            )
        ));
    }

    // ===== KB_Backend_Controller: JSON endpoint for fast AJAX refresh =====
    /**
     * Get task data as JSON (for fast AJAX refresh without page reload)
     */
    public function getData()
    {
        $project = $this->getProject();
        $this->migrateProjectNormalPriorityToMedium((int) $project['id']);

        if (isset($_GET['search'])) {
            $search = $this->helper->projectHeader->getSearchQuery($project);
            $search = $this->enhanceSearchQuery($search);
        } else {
            $search = $this->getDefaultSearchQuery();
            if ($search !== '') {
                $search = $this->enhanceSearchQuery($search);
            }
        }

        $sorting = $this->request->getStringParam('sorting', '');
        $groupBy = $this->request->getStringParam('group_by', 'none');

        if (method_exists($this->taskGanttFormatter, 'setGroupBy')) {
            $this->taskGanttFormatter->setGroupBy($groupBy);
        }

        $filter = $this->taskLexer->build($search)->withFilter(new TaskProjectFilter($project['id']));

        if ($sorting === '') {
            $sorting = $this->configModel->get('dhtmlgantt_task_sort', 'board');
        }

        if ($sorting === 'date') {
            $filter->getQuery()->asc(TaskModel::TABLE.'.date_started')->asc(TaskModel::TABLE.'.date_due');
        } else {
            $filter->getQuery()->asc('column_position')->asc(TaskModel::TABLE.'.position');
        }

        if (method_exists($this->taskGanttFormatter, 'setProject')) {
            $this->taskGanttFormatter->setProject($project);
        }

        // Return JSON data directly
        $this->response->json($filter->format($this->taskGanttFormatter));
    }


    // ===== KB_Backend_Controller / KB_Task_Types: Save task updates =====
    /**
     * Save task updates (title, dates, priority, etc.)
     */
    public function save()
    {
        $this->getProject();
        $changes = $this->request->getJson() ?: array();
        $values = [];

        $task_id = isset($changes['id']) ? (int) $changes['id'] : 0;
        if ($task_id <= 0) {
            return $this->response->json(array('result' => 'error', 'message' => 'Missing task id'), 400);
        }
        $values['id'] = $task_id;

        $metadata = $this->taskMetadataModel->getAll($task_id);
        $currentTaskType = $metadata['task_type'] ?? 'task';


        // Update title/description
        if (! empty($changes['text'])) {
            $values['title'] = $changes['text'];
        }

        // Update start date
        if (! empty($changes['start_date'])) {
            $startTime = strtotime($changes['start_date']);
            if ($startTime !== false) {
                $values['date_started'] = $startTime;
            }
        }

        // Update end/due date
        if (! empty($changes['end_date'])) {
            $endTime = strtotime($changes['end_date']);
            if ($endTime !== false) {
                $values['date_due'] = $endTime;
            }
        }

        // Update priority
        if (isset($changes['priority'])) {
            $priorityMap = array(
                'low' => 1,
                'medium' => 2,
                'high' => 3,
                'normal' => 2, // Legacy client value: treat as medium
            );
            if (isset($priorityMap[$changes['priority']])) {
                $values['priority'] = $priorityMap[$changes['priority']];
            }
        }
        
        // Update assignee (owner_id)
        if (isset($changes['owner_id'])) {
            $values['owner_id'] = (int) $changes['owner_id'];
        }
        
        // Handle milestone status
        if (isset($changes['is_milestone'])) {
            $isMilestone = $changes['is_milestone'] ? '1' : '0';
            $this->taskMetadataModel->save($task_id, array('is_milestone' => $isMilestone));
        }
        
        // ✅ Handle task_type (task, milestone, sprint)
        if (isset($changes['task_type']) && $changes['task_type'] !== '') {
            $currentTaskType = $changes['task_type'];
            $this->taskMetadataModel->save($task_id, array('task_type' => $currentTaskType));
        }
        
        // ✅ FIX: Handle category_id updates
        if (isset($changes['category_id'])) {
            $values['category_id'] = (int) $changes['category_id'];
        }
        
        // Validate sprint child tasks and normalize IDs.
        $hasChildTasksPayload = array_key_exists('child_tasks', $changes);
        $newChildIds = $hasChildTasksPayload ? $this->normalizeChildTaskIds($changes['child_tasks']) : array();

        if ($currentTaskType === 'sprint') {
            if ((isset($changes['task_type']) && $changes['task_type'] === 'sprint' && count($newChildIds) === 0)
                || ($hasChildTasksPayload && count($newChildIds) === 0)) {
                return $this->response->json(array(
                    'result' => 'error',
                    'message' => 'Sprint must contain at least one task'
                ), 400);
            }
        }
        
        // ✅ FIX: Only handle sprint child_tasks if task is ALREADY a sprint
        // Don't auto-convert tasks to sprints just because child_tasks array is sent!
        if ($hasChildTasksPayload && $currentTaskType === 'sprint') {
            
            // Get existing child task IDs
            $existingChildIds = $this->getExistingChildIds($task_id);
            
            // Determine which links to add and remove
            $toAdd = array_diff($newChildIds, $existingChildIds);
            $toRemove = array_diff($existingChildIds, $newChildIds);
            
            
            $linkId = $this->getLinkIdFromConfig('dhtmlgantt_link_parent_id', 'is a parent of');

            if ($linkId) {
                foreach ($toRemove as $childId) {
                    $this->removeParentChildLink($task_id, (int)$childId);
                }
                
                foreach ($toAdd as $childId) {
                    $this->taskLinkModel->create($task_id, (int)$childId, $linkId);
                }
            }
        }

        if (isset($changes['group_id'])) {
            $this->taskMetadataModel->save($task_id, array('group_id' => (int)$changes['group_id']));
        }
        if (isset($changes['sprint_id'])) {
            $newSprintId = (int) $changes['sprint_id'];
            $this->taskMetadataModel->save($task_id, array('sprint_id' => $newSprintId));
            if ($currentTaskType !== 'sprint') {
                $this->assignTaskToSprint($task_id, $newSprintId);
            }
        }

        if (count($values) > 1) {
            $result = $this->taskModificationModel->update($values);

            if (! $result) {
                $this->response->json(array('result' => 'error', 'message' => 'Unable to save task'), 400);
            } else {
                $this->response->json(array('result' => 'ok', 'message' => 'Task updated successfully'), 200);
            }
        } else {
            $this->response->json(array('result' => 'ok', 'message' => 'No changes'), 200);
        }
    }

    // ===== KB_Backend_Controller / KB_Sprints_Logic: Create new task =====
    /**
     * Create new task
     */
    public function create()
    {
        $project = $this->getProject();
        $data = $this->request->getJson() ?: array();

        $createdTaskType = isset($data['task_type']) && $data['task_type'] !== '' ? $data['task_type'] : 'task';
        $childTaskIds = $this->normalizeChildTaskIds($data['child_tasks'] ?? array());
        if ($createdTaskType === 'sprint' && count($childTaskIds) === 0) {
            return $this->response->json(array(
                'result' => 'error',
                'message' => 'Sprint must contain at least one task'
            ), 400);
        }

        // Map priority from string to integer
        $priority = 2; // default to medium
        if (isset($data['priority'])) {
            $priorityMap = array(
                'low' => 1,
                'medium' => 2,
                'high' => 3,
                'normal' => 2, // Legacy client value: treat as medium
            );
            if (isset($priorityMap[$data['priority']])) {
                $priority = $priorityMap[$data['priority']];
            }
        }

        $task_id = $this->taskCreationModel->create(array(
            'project_id' => $project['id'],
            'title' => $data['text'] ?? 'New Task',
            'date_started' => !empty($data['start_date']) ? strtotime($data['start_date']) : null,
            'date_due' => !empty($data['end_date']) ? strtotime($data['end_date']) : null,
            'priority' => $priority,
            'owner_id' => isset($data['owner_id']) ? (int) $data['owner_id'] : 0,
            'category_id' => isset($data['category_id']) ? (int) $data['category_id'] : 0,  // ✅ FIX: Include category_id
            'creator_id' => $this->userSession->getId(),
        ));

        if ($task_id) {
            // Save milestone status if provided
            if (isset($data['is_milestone'])) {
                $isMilestone = $data['is_milestone'] ? '1' : '0';
                $this->taskMetadataModel->save($task_id, array('is_milestone' => $isMilestone));
            }

            // Handle task_type metadata (task, milestone, sprint)
            $this->taskMetadataModel->save($task_id, array('task_type' => $createdTaskType));

            if (isset($data['sprint_id'])) {
                $newSprintId = (int) $data['sprint_id'];
                $this->taskMetadataModel->save($task_id, array('sprint_id' => $newSprintId));
                if ($createdTaskType !== 'sprint') {
                    $this->assignTaskToSprint($task_id, $newSprintId);
                }
            }

            // If sprint, create parent-child links immediately
            if ($createdTaskType === 'sprint') {
                $linkId = $this->getLinkIdFromConfig('dhtmlgantt_link_parent_id', 'is a parent of');
                if ($linkId) {
                    foreach ($childTaskIds as $childId) {
                        if ($childId > 0) {
                            $this->taskLinkModel->create($task_id, $childId, $linkId);
                        }
                    }
                }
            }
            
            $this->response->json(array(
                'result' => 'ok',
                'id' => $task_id,
                'message' => 'Task created successfully'
            ), 201);
        } else {
            $this->response->json(array(
                'result' => 'error',
                'message' => 'Unable to create task'
            ), 400);
        }
    }

    /**
     * Delete task
     */
    public function remove()
    {
        $this->getProject();
        $data = $this->request->getJson();
        $task_id = (int) ($data['id'] ?? 0);

        if ($task_id && $this->taskModel->remove($task_id)) {
            $this->response->json(array(
                'result' => 'ok',
                'message' => 'Task deleted successfully'
            ), 200);
        } else {
            $this->response->json(array(
                'result' => 'error',
                'message' => 'Unable to delete task'
            ), 400);
        }
    }

    /**
     * Save task dependency (link connection)
     */
    public function dependency()
    {
        try {
            $project = $this->getProject();
            
            $data = $this->request->getJson();
            
            if (empty($data['source']) || empty($data['target'])) {
                $this->response->json(array('result' => 'error', 'message' => 'Missing task IDs'), 400);
                return;
            }
        } catch (\Exception $e) {
            $this->response->json(array('result' => 'error', 'message' => 'Server error: ' . $e->getMessage()), 500);
            return;
        }

        try {
            $sourceTaskId = (int) $data['source'];
            $targetTaskId = (int) $data['target'];

            // Validate that both tasks exist and belong to the current project
            $sourceTask = $this->taskFinderModel->getById($sourceTaskId);
            $targetTask = $this->taskFinderModel->getById($targetTaskId);

            if (!$sourceTask || !$targetTask) {
                $this->response->json(array('result' => 'error', 'message' => 'One or both tasks not found'), 404);
                return;
            }

            if ($sourceTask['project_id'] != $project['id'] || $targetTask['project_id'] != $project['id']) {
                $this->response->json(array('result' => 'error', 'message' => 'Tasks must belong to the same project'), 403);
                return;
            }

            // ✅ Determine link type based on 'type' parameter (moved up before circular check)
            // type = 'child' means creating parent-child relationship
            // any numeric DHTMLX type ("0" FS, "1" SS, "2" FF, "3" SF) means dependency (blocks)
            $linkType = isset($data['type']) ? $data['type'] : 'blocks';
            $isParentChild = ($linkType === 'child');
            $linkId = $isParentChild
                ? $this->getLinkIdFromConfig('dhtmlgantt_link_child_id', 'is a child of')
                : $this->getLinkIdFromConfig('dhtmlgantt_link_blocks_id', 'blocks');

            if (!$linkId) {
                $this->response->json(array('result' => 'error', 'message' => 'Link type not configured'), 500);
                return;
            }

            // ? Check for circular dependencies ONLY for "blocks" relationships, NOT parent-child
            if (!$isParentChild && $this->wouldCreateCircularDependency($sourceTaskId, $targetTaskId)) {
                $this->response->json(array('result' => 'error', 'message' => 'Circular dependency detected'), 400);
                return;
            }

            // Create link: TaskLinkModel::create() expects 3 separate arguments: (taskId, oppositeTaskId, linkId)
            $result = $this->taskLinkModel->create($sourceTaskId, $targetTaskId, $linkId);

            if ($result) {
                $this->response->json(array('result' => 'ok', 'message' => 'Dependency created successfully'), 201);
            } else {
                $this->response->json(array('result' => 'error', 'message' => 'Unable to create dependency'), 500);
            }
        } catch (\Exception $e) {
            $this->response->json(array('result' => 'error', 'message' => 'Server error: ' . $e->getMessage()), 500);
        }
    }

    // ===== KB_Task_Dependencies: Remove task dependency =====
    /**
     * Remove task dependency
     */
    public function removeDependency()
    {
        try {
            $this->getProject();
            $data = $this->request->getJson();
            
            if (empty($data['id'])) {
                $this->response->json(array('result' => 'error', 'message' => 'Missing link ID'), 400);
                return;
            }

            $linkId = (int) $data['id'];
            
            $result = $this->taskLinkModel->remove($linkId);
            
            if ($result) {
                $this->response->json(array('result' => 'ok', 'message' => 'Dependency removed successfully'), 200);
            } else {
                $this->response->json(array('result' => 'error', 'message' => 'Unable to remove dependency'), 500);
            }
        } catch (\Exception $e) {
            $this->response->json(array('result' => 'error', 'message' => 'Server error: ' . $e->getMessage()), 500);
        }
    }

    /**
     * Check if creating a dependency would create a circular reference
     */
    private function wouldCreateCircularDependency($sourceTaskId, $targetTaskId)
    {
        // Get all tasks that depend on the target task
        $dependentTasks = $this->getAllDependentTasks($targetTaskId);
        
        // If the source task is in the dependent tasks list, it would create a cycle
        return in_array($sourceTaskId, $dependentTasks);
    }

    /**
     * Get all tasks that depend on a given task (recursive)
     * ✅ ONLY checks "blocks" relationships, NOT parent-child relationships
     */
    private function getAllDependentTasks($taskId, $visited = array())
    {
        if (in_array($taskId, $visited)) {
            return array(); // Prevent infinite recursion
        }

        $visited[] = $taskId;
        $dependentTasks = array();
        $linkIds = $this->getLinkIds();
        $blocksLinkId = (int) $linkIds['blocks'];
        $blockedByLinkId = (int) $linkIds['blocked_by'];

        // Get all tasks that have this task as a dependency
        $links = $this->taskLinkModel->getAll($taskId);
        
        foreach ($links as $link) {
            // ✅ ONLY check "blocks" relationships, skip parent-child relationships
            $linkId = isset($link['link_id']) ? (int) $link['link_id'] : 0;
            if ($linkId) {
                if ($linkId !== $blocksLinkId && $linkId !== $blockedByLinkId) {
                    continue; // Skip non-dependency links (e.g., parent-child)
                }
            } else {
                $linkLabel = strtolower($link['label'] ?? '');
                if ($linkLabel !== 'blocks' && $linkLabel !== 'is blocked by') {
                    continue; // Skip non-dependency links (e.g., parent-child)
                }
            }
            
            $dependentTaskId = $link['task_id'];
            $dependentTasks[] = $dependentTaskId;
            
            // Recursively get tasks that depend on this dependent task
            $subDependents = $this->getAllDependentTasks($dependentTaskId, $visited);
            $dependentTasks = array_merge($dependentTasks, $subDependents);
        }

        return array_unique($dependentTasks);
    }

    /**
     * Get link ID by label (e.g., 'blocks', 'is blocked by')
     */
    private function getLinkIdFromConfig(string $configKey, string $fallbackLabel): int
    {
        if (isset($this->linkIdCache[$configKey])) {
            return $this->linkIdCache[$configKey];
        }

        $configuredId = (int) $this->configModel->get($configKey, 0);
        if ($configuredId > 0) {
            $this->linkIdCache[$configKey] = $configuredId;
            return $configuredId;
        }

        $resolvedId = $this->getLinkIdByLabel($fallbackLabel);
        $this->linkIdCache[$configKey] = $resolvedId;

        return $resolvedId;
    }

    private function getLinkIds(): array
    {
        return array(
            'parent' => $this->getLinkIdFromConfig('dhtmlgantt_link_parent_id', 'is a parent of'),
            'child' => $this->getLinkIdFromConfig('dhtmlgantt_link_child_id', 'is a child of'),
            'blocks' => $this->getLinkIdFromConfig('dhtmlgantt_link_blocks_id', 'blocks'),
            'blocked_by' => $this->getLinkIdFromConfig('dhtmlgantt_link_blocked_by_id', 'is blocked by'),
        );
    }

    private function getLinkIdByLabel($label)
    {
        $link = $this->db->table('links')->eq('label', $label)->findOne();
        return $link ? (int) $link['id'] : 0;
    }
    
    /**
     * Get existing child task IDs for a parent task (sprint)
     * Reads from task_has_links table using configured link IDs.
     */
    private function getExistingChildIds($parentId)
    {
        $childIds = array();
        $linkIds = $this->getLinkIds();
        $parentLinkId = (int) $linkIds['parent'];
        $childLinkId = (int) $linkIds['child'];
        
        // Case 1: Links where parent is task_id with link_id for parent
        $rows = $this->db->table('task_has_links')
            ->join('links', 'id', 'link_id')
            ->columns('task_has_links.link_id', 'task_has_links.opposite_task_id')
            ->eq('task_has_links.task_id', $parentId)
            ->findAll();
        
        foreach ($rows as $row) {
            $linkId = (int) ($row['link_id'] ?? ($row['task_has_links.link_id'] ?? 0));
            if ($parentLinkId && $linkId == $parentLinkId) {
                $childId = (int) ($row['opposite_task_id'] ?? ($row['task_has_links.opposite_task_id'] ?? 0));
                if ($childId > 0) {
                    $childIds[] = $childId;
                }
            }
        }
        
        // Case 2: Links where parent is opposite_task_id with link_id for child
        $rows = $this->db->table('task_has_links')
            ->join('links', 'id', 'link_id')
            ->columns('task_has_links.link_id', 'task_has_links.task_id')
            ->eq('task_has_links.opposite_task_id', $parentId)
            ->findAll();
        
        foreach ($rows as $row) {
            $linkId = (int) ($row['link_id'] ?? ($row['task_has_links.link_id'] ?? 0));
            if ($childLinkId && $linkId == $childLinkId) {
                $childId = (int) ($row['task_id'] ?? ($row['task_has_links.task_id'] ?? 0));
                if ($childId > 0) {
                    $childIds[] = $childId;
                }
            }
        }
        
        return array_unique($childIds);
    }
    
    /**
     * Remove parent-child link between parent and child task
     */
    private function removeParentChildLink($parentId, $childId)
    {
        // Find and remove the link in task_has_links table
        // Could be stored as (parent, child, "is a parent of") OR (child, parent, "is a child of")
        
        $linkId = $this->getLinkIdFromConfig('dhtmlgantt_link_parent_id', 'is a parent of');
        if ($linkId) {
            $this->db->table('task_has_links')
                ->eq('task_id', $parentId)
                ->eq('opposite_task_id', $childId)
                ->eq('link_id', $linkId)
                ->remove();
        }
        
        $linkId = $this->getLinkIdFromConfig('dhtmlgantt_link_child_id', 'is a child of');
        if ($linkId) {
            $this->db->table('task_has_links')
                ->eq('task_id', $childId)
                ->eq('opposite_task_id', $parentId)
                ->eq('link_id', $linkId)
                ->remove();
        }
        
    }

    private function assignTaskToSprint(int $taskId, int $newSprintId): void
    {
        $currentSprintId = $this->getSprintParentId($taskId);

        if ($currentSprintId && $currentSprintId !== $newSprintId) {
            $this->removeParentChildLink($currentSprintId, $taskId);
        }

        if ($newSprintId <= 0) {
            return;
        }

        if (!$this->isSprintTask($newSprintId)) {
            return;
        }

        if ($currentSprintId === $newSprintId) {
            return;
        }

        $linkId = $this->getLinkIdFromConfig('dhtmlgantt_link_parent_id', 'is a parent of');
        if ($linkId) {
            $this->taskLinkModel->create($newSprintId, $taskId, $linkId);
        }
    }

    private function getSprintParentId(int $childId): ?int
    {
        $linkIds = $this->getLinkIds();
        $parentLinkId = (int) $linkIds['parent'];
        $childLinkId = (int) $linkIds['child'];

        $rows = $this->db->table('task_has_links')
            ->join('links', 'id', 'link_id')
            ->columns('task_has_links.link_id', 'task_has_links.task_id', 'task_has_links.opposite_task_id')
            ->eq('task_has_links.task_id', $childId)
            ->findAll();

        foreach ($rows as $row) {
            $linkId = (int) ($row['link_id'] ?? ($row['task_has_links.link_id'] ?? 0));
            if ($childLinkId && $linkId === $childLinkId) {
                $parentId = (int) ($row['opposite_task_id'] ?? ($row['task_has_links.opposite_task_id'] ?? 0));
                if ($parentId > 0 && $this->isSprintTask($parentId)) {
                    return $parentId;
                }
            }
        }

        $rows = $this->db->table('task_has_links')
            ->join('links', 'id', 'link_id')
            ->columns('task_has_links.link_id', 'task_has_links.task_id', 'task_has_links.opposite_task_id')
            ->eq('task_has_links.opposite_task_id', $childId)
            ->findAll();

        foreach ($rows as $row) {
            $linkId = (int) ($row['link_id'] ?? ($row['task_has_links.link_id'] ?? 0));
            if ($parentLinkId && $linkId === $parentLinkId) {
                $parentId = (int) ($row['task_id'] ?? ($row['task_has_links.task_id'] ?? 0));
                if ($parentId > 0 && $this->isSprintTask($parentId)) {
                    return $parentId;
                }
            }
        }

        return null;
    }

    private function isSprintTask(int $taskId): bool
    {
        if ($taskId <= 0) {
            return false;
        }
        $metadata = $this->taskMetadataModel->getAll($taskId);
        return isset($metadata['task_type']) && $metadata['task_type'] === 'sprint';
    }
    
    // ===== KB_Task_Dependencies: Add task dependency =====
    // POST /dhtmlxgantt/:project_id/dependency
    public function addDependency()
    {
        $project = $this->getProject();
        $payload = json_decode($this->request->getBody(), true) ?: [];

        $source = (int) ($payload['source'] ?? 0);
        $target = (int) ($payload['target'] ?? 0);

        // 1) Basic checks
        if (!$source || !$target || $source === $target) {
            return $this->response->json(['result' => 'error','message' => 'Invalid source/target'], 400);
        }

        // 2) SAME-LEVEL RULE
        $s = $this->taskModel->getById($source);
        $t = $this->taskModel->getById($target);
        $sParent = (int) ($s['parent_id'] ?? 0);
        $tParent = (int) ($t['parent_id'] ?? 0);

        $sameLevel = (($sParent === 0 && $tParent === 0) || ($sParent !== 0 && $sParent === $tParent));
        if (!$sameLevel) {
            return $this->response->json(['result' => 'error','message' => 'Rule: only siblings or top-level tasks can be linked'], 400);
        }

        // 3) CIRCULAR check (cheap)
        if ($this->taskLinkModel->hasLink($target, $source)) {
            return $this->response->json(['result' => 'error','message' => 'Circular dependency detected'], 400);
        }

        // 4) Create internal link: “blocks” from source → target
        $linkId = $this->getLinkIdFromConfig('dhtmlgantt_link_blocks_id', 'blocks');
        if (!$linkId) {
            return $this->response->json(['result' => 'error','message' => 'Link type not configured'], 500);
        }

        $ok = $this->taskLinkModel->create($source, $target, $linkId);
        if (!$ok) {
            return $this->response->json(['result' => 'error','message' => 'Could not create dependency'], 500);
        }

        return $this->response->json(['result' => 'ok']);
    }

    /**
     * Save or update "Move Dependencies with Task" setting (per project)
     */
    public function saveMoveDependenciesSetting()
    {
        $project = $this->getProject();
        $enabled = $this->request->getStringParam('enabled') === 'true';

        // Save per-project setting in metadata
        $this->projectMetadataModel->save($project['id'], [
            'move_dependencies_enabled' => $enabled ? '1' : '0',
        ]);

        $this->response->json([
            'result' => 'ok',
            'project_id' => $project['id'],
            'enabled' => $enabled,
        ]);
    }

    /**
     * ✅ SMART SEARCH ENHANCEMENT V2
     * Automatically detects username OR user group searches
     * Adds appropriate prefix: "assignee:" for users, "group:" for user groups
     * Makes search more intuitive for stakeholders unfamiliar with Kanboard syntax
     * 
     * @param string $search Original search query
     * @return string Enhanced search query
     */
    private function enhanceSearchQuery($search)
    {
        // Trim whitespace
        $search = trim($search);
        
        // If empty, return as-is
        if (empty($search)) {
            return $search;
        }
        
        // List of Kanboard search keywords/filters
        $kanboardKeywords = [
            'assignee:', 'creator:', 'category:', 'color:', 'column:', 
            'description:', 'due:', 'modified:', 'created:', 'status:', 
            'title:', 'reference:', 'link:', 'swimlane:', 'tag:', 
            'priority:', 'project:', 'subtask:', 'group:'
        ];
        
        // Check if search already contains a Kanboard keyword
        foreach ($kanboardKeywords as $keyword) {
            if (stripos($search, $keyword) !== false) {
                // Already has a filter keyword, return as-is
                return $search;
            }
        }
        
        // Check if it's a simple word/phrase (likely a username or group name)
        // If it contains only alphanumeric, spaces, dots, underscores, hyphens
        if (preg_match('/^[\w\s\.\-]+$/i', $search)) {
            $project = $this->getProject();
            $searchLower = strtolower($search);
            
            // PRIORITY 1: Check user groups first (organizational unit)
            $groups = $this->groupModel->getAll();
            foreach ($groups as $group) {
                $groupName = strtolower($group['name']);
                
                // If search matches group name (exact or partial)
                if ($groupName === $searchLower || 
                    strpos($groupName, $searchLower) !== false) {
                    
                    // Get all users in this group
                    $groupMembers = $this->groupMemberModel->getMembers($group['id']);
                    
                    if (!empty($groupMembers)) {
                        // Build OR query: assignee:user1 assignee:user2 assignee:user3
                        $userQueries = [];
                        foreach ($groupMembers as $member) {
                            $userQueries[] = 'assignee:' . $member['username'];
                        }
                        
                        // Join with OR logic (space-separated in Kanboard means OR for same field)
                        return implode(' ', $userQueries);
                    } else {
                        // Group exists but has no members, return impossible query
                        return 'assignee:__NOBODY__';
                    }
                }
            }
            
            // PRIORITY 2: Check users/assignees in this project
            $users = $this->projectUserRoleModel->getUsers($project['id']);
            foreach ($users as $user) {
                $username = strtolower($user['username']);
                $name = strtolower($user['name'] ?? '');
                
                // If search matches username or name (exact or partial)
                if ($username === $searchLower || $name === $searchLower || 
                    strpos($username, $searchLower) !== false || 
                    strpos($name, $searchLower) !== false) {
                    return 'assignee:' . $search;
                }
            }
            
            // PRIORITY 3: If not found in either, default to assignee search
            // (More common use case than group)
            return 'assignee:' . $search;
        }
        
        // For complex queries with special characters, return as-is
        return $search;
    }

    /**
     * Get project users and groups for assignment dropdowns
     */
    public function getProjectMembers()
    {
        try {
            $project = $this->getProject();
            
            // Get users assigned to this project
            $projectUsers = $this->projectUserRoleModel->getUsers($project['id']);
            
            $formattedUsers = array();
            
            // Add "Unassigned" option
            $formattedUsers[] = array(
                'key' => 0,
                'label' => t('Unassigned')
            );
            
            // Format users
            foreach ($projectUsers as $user) {
                $userId = isset($user['id']) ? $user['id'] : 0;
                $userName = isset($user['username']) ? $user['username'] : 
                           (isset($user['name']) && $user['name'] ? $user['name'] : 'User #' . $userId);
                
                if ($userId > 0) {
                    $formattedUsers[] = array(
                        'key' => (int)$userId,
                        'label' => $userName
                    );
                }
            }
            
            // ✅ Get all project categories so newly created categories appear in Add Task immediately
            $categories = $this->getAllProjectCategories($project['id']);
            $formattedGroups = array();
            
            // Add "No Category" option
            $formattedGroups[] = array(
                'key' => 0,
                'label' => t('No Category'),
                'color' => '#bdc3c7',
            );
            
            // Format categories for frontend dropdown
            foreach ($categories as $category) {
                $formattedGroups[] = array(
                    'key' => (int)$category['id'],
                    'label' => $category['name'],
                    'color' => isset($category['color']) && $category['color'] !== '' ? $category['color'] : '#bdc3c7',
                    'border' => isset($category['border']) && $category['border'] !== '' ? $category['border'] : (isset($category['color']) && $category['color'] !== '' ? $category['color'] : '#bdc3c7'),
                );
            }
            
            
            
            $this->response->json(array(
                'result' => 'ok',
                'users' => $formattedUsers,
                'groups' => $formattedGroups
            ));
        } catch (\Exception $e) {
            $this->response->json(array(
                'result' => 'error',
                'message' => $e->getMessage()
            ), 500);
        }
    }

    /**
     * Get all project categories with resolved Kanboard colors.
     *
     * @access private
     * @param  int $project_id
     * @return array
     */
    private function getAllProjectCategories($project_id)
    {
        $categories = $this->categoryModel->getAll($project_id);

        if (empty($categories)) {
            return array();
        }

        $result = array();

        foreach ($categories as $category) {
            $result[] = $this->applyCategoryColor($category);
        }

        return $result;
    }

    /**
     * Get only the CATEGORIES that are actually used by tasks in this project
     * 
     * @access private
     * @param  int $project_id
     * @return array Array of unique categories used in the project with their colors
     */
    private function getProjectGroups($project_id)
    {
        $tasks = $this->taskFinderModel->getAll($project_id);
        if (empty($tasks)) {
            return array();
        }

        $categoryIds = array();
        foreach ($tasks as $task) {
            if (!empty($task['category_id'])) {
                $categoryId = (int) $task['category_id'];
                $categoryIds[$categoryId] = $categoryId;
            }
        }

        if (empty($categoryIds)) {
            return array();
        }

        $categories = array();
        foreach ($categoryIds as $categoryId) {
            $category = $this->categoryModel->getById($categoryId);
            if ($category) {
                $categories[] = $this->applyCategoryColor($category);
            }
        }

        return $categories;
    }

    /**
     * Resolve category color to a stable hex value expected by the frontend.
     *
     * @access private
     * @param  array $category
     * @return array
     */
    private function applyCategoryColor(array $category)
    {
        $category['color'] = '#bdc3c7';
        $category['border'] = '#95a5a6';

        if (!empty($category['color_id'])) {
            $colorProps = $this->colorModel->getColorProperties($category['color_id']);
            if ($colorProps && isset($colorProps['background']) && !empty($colorProps['background'])) {
                $category['color'] = $colorProps['background'];
            }
            if ($colorProps && isset($colorProps['border']) && !empty($colorProps['border'])) {
                $category['border'] = $colorProps['border'];
            }
        }

        if (empty($category['color'])) {
            $category['color'] = '#bdc3c7';
        }
        if (empty($category['border'])) {
            $category['border'] = $category['color'];
        }

        return $category;
    }

    private function normalizeChildTaskIds($rawChildTasks): array
    {
        if (is_string($rawChildTasks) && trim($rawChildTasks) !== '') {
            $rawChildTasks = explode(',', $rawChildTasks);
        }

        if (!is_array($rawChildTasks)) {
            return array();
        }

        $childIds = array_values(array_unique(array_map('intval', $rawChildTasks)));
        return array_values(array_filter($childIds, function ($id) {
            return $id > 0;
        }));
    }

    private function migrateProjectNormalPriorityToMedium(int $projectId): void
    {
        if ($projectId <= 0) {
            return;
        }

        $this->db->table(TaskModel::TABLE)
            ->eq('project_id', $projectId)
            ->eq('priority', 0)
            ->update(array('priority' => 2));
    }

    private function getDefaultSearchQuery(): string
    {
        return trim((string) $this->configModel->get('dhtmlgantt_default_search', ''));
    }

    /**
     * Return milestone task IDs for a project (used to hide them on the board)
     */
    public function getMilestones()
    {
        try {
            $project = $this->getProject();
            $projectId = (int) $project['id'];

            $rows = $this->db->table('task_has_metadata')
                ->join('tasks', 'id', 'task_id')
                ->columns('task_has_metadata.task_id')
                ->eq('tasks.project_id', $projectId)
                ->eq('task_has_metadata.name', 'is_milestone')
                ->eq('task_has_metadata.value', '1')
                ->findAll();

            $milestoneIds = array();
            foreach ($rows as $row) {
                $id = (int) ($row['task_id'] ?? ($row['task_has_metadata.task_id'] ?? 0));
                if ($id > 0) {
                    $milestoneIds[] = $id;
                }
            }

            $this->response->json(array(
                'result'       => 'ok',
                'milestone_ids' => $milestoneIds,
            ));
        } catch (\Exception $e) {
            $this->response->json(array(
                'result'  => 'error',
                'message' => $e->getMessage(),
            ), 500);
        }
    }

    private function getPluginId(): string
    {
        return basename(dirname(__DIR__));
    }

}
