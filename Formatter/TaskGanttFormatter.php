<?php

namespace Kanboard\Plugin\DhtmlGantt\Formatter;

use Kanboard\Core\Filter\FormatterInterface;
use Kanboard\Formatter\BaseFormatter;

/**
 * Task Gantt Formatter for DHtmlX Gantt
 *
 * KB_Backend_Formatter
 *   - Shapes Kanboard task records into the data structures used by
 *     the frontend DHTMLX Gantt chart.
 *
 * KB_Sprints_Logic
 *   - Resolves sprint IDs, sprint child tasks, and sprint duration
 *     information for the chart.
 *
 * KB_Task_Types
 *   - Maps metadata (task_type, is_milestone) into the fields consumed
 *     by the JS side and preserves those types across saves.
 *
 * KB_Grouping_Assignee / KB_Grouping_Category / KB_Grouping_Sprint
 *   - Provides grouping keys and labels for assignee, category, and
 *     sprint grouping modes.
 *
 * See KB_COMMENT_TABLE.md for a full description of the KB_* tags used
 * across this plugin.
 *
 * @package  Kanboard\Plugin\DhtmlGantt\Formatter
 * @author   Your Development Team
 */
class TaskGanttFormatter extends BaseFormatter implements FormatterInterface
{
    /**
     * Local cache for project columns
     *
     * @access private
     * @var array
     */
    private $columns = array();

    private $excludedColumns = null;

    private $linkIdCache = [];

    // ===== KB_Grouping_Assignee / KB_Grouping_Category / KB_Grouping_Sprint =====
    protected $groupBy = 'none'; // 'none' | 'group' | 'assignee' | 'sprint'

    public function setGroupBy(string $mode)
    {
        $allowed = ['none','group','assignee','sprint'];
        $this->groupBy = in_array($mode, $allowed, true) ? $mode : 'none';
        return $this;
    }

    /**
     * Apply formatter for DHtmlX Gantt
     *
     * @access public
     * @return array
     */
    public function format()
    {
        $tasks = array();
        $excludedColumns = $this->getExcludedColumns();
        $rawTasks = $this->query->findAll();
        $seenIds = array();

        foreach ($rawTasks as $task) {
            $taskId = isset($task['id']) ? (int) $task['id'] : 0;
            if ($taskId <= 0) {
                continue;
            }

            if (!empty($excludedColumns) && isset($task['column_name'])) {
                $columnName = strtolower((string) $task['column_name']);
                if (in_array($columnName, $excludedColumns, true)) {
                    continue;
                }
            }

            // ✅ Skip closed tasks (is_active == 0 means task is closed)
            if (isset($task['is_active']) && $task['is_active'] == 0) {
                continue;
            }

            $formattedTask = $this->formatTask($task);
            $formattedTaskId = (string) $formattedTask['id'];
            if (!isset($seenIds[$formattedTaskId])) {
                $tasks[] = $formattedTask;
                $seenIds[$formattedTaskId] = true;
            }

            // Handle subtasks
            $subTasks = $this->subtaskModel->getAll($taskId);
            if (!empty($subTasks)) {
                $subtaskData = $this->formatSubTasks($subTasks, $task, $seenIds);
                $tasks = array_merge($tasks, $subtaskData);
            }
        }

        // Get task links for dependencies
        $links = $this->formatLinks($rawTasks);

        // Sort sprints to the top so they render above regular tasks in the Gantt tree.
        usort($tasks, function ($a, $b) {
            $aIsSprint = (isset($a['type']) && $a['type'] === 'project') ? 1 : 0;
            $bIsSprint = (isset($b['type']) && $b['type'] === 'project') ? 1 : 0;
            return $bIsSprint - $aIsSprint;
        });

        // --- GROUPING ---
        if ($this->groupBy === 'none') {
            return array('data' => $tasks, 'links' => $links);
        }

        $key = $this->groupBy; // 'group' | 'assignee' | 'sprint'
        $buckets = [];
        $subtasks = [];

        // Separate subtasks (ids like "subtask_123") so they keep their parent task
        foreach ($tasks as $it) {
            $isSubtask = is_string($it['id']) && strpos($it['id'], 'subtask_') === 0;
            if ($isSubtask) {
                $subtasks[] = $it;
                continue;
            }
            $label = isset($it[$key]) && $it[$key] !== '' ? $it[$key] : '—';
            if (!isset($buckets[$label])) $buckets[$label] = [];
            $buckets[$label][] = $it;
        }

        $data = [];
        $parentId = $this->getGroupingSeed();

        foreach ($buckets as $label => $rows) {
            // compute summary range + avg progress
            $startMin = null; $endMax = null; $progressSum = 0.0; $count = 0;

            foreach ($rows as $r) {
                $s = strtotime($r['start_date']);
                $e = !empty($r['end_date']) ? strtotime($r['end_date']) : ($s + ($r['duration'] * 86400));
                $startMin = $startMin === null ? $s : min($startMin, $s);
                $endMax   = $endMax === null   ? $e : max($endMax, $e);
                $progressSum += (float) $r['progress'];
                $count++;
            }

            $fallbackStart = $this->todayStart();
            $fallbackEnd = $fallbackStart + 86400;
            $rangeStart = $startMin ?: $fallbackStart;
            $rangeEnd = $endMax ?: $fallbackEnd;

            $parent = array(
                'id'         => $parentId,
                'text'       => ucfirst($this->groupBy).': '.$label,
                'start_date' => date('Y-m-d H:i', $rangeStart),
                'end_date'   => date('Y-m-d H:i', $rangeEnd),
                'duration'   => max(1, (int) ceil(($rangeEnd - $rangeStart) / 86400)),
                'progress'   => $count ? $progressSum / $count : 0,
                'type'       => 'project',
                'readonly'   => true,
                'open'       => true,
                'parent'     => 0,
            );
            $data[] = $parent;

            foreach ($rows as $r) {
                // re-parent task under the group parent
                $r['parent'] = $parentId;
                $data[] = $r;

                // append its subtasks (already have parent == task id)
                foreach ($subtasks as $st) {
                    if ((string)$st['parent'] === (string)$r['id']) {
                        $data[] = $st;
                    }
                }
            }

            $parentId--;
        }

        return array('data' => $data, 'links' => $links);

    }

    // ===== KB_Task_Types / KB_Backend_Formatter: Format task for DHTMLX Gantt =====
    /**
     * Format a single task for DHtmlX Gantt
     *
     * @access private
     * @param  array  $task
     * @return array
     */
    private function formatTask(array $task)
    {
        $taskId = isset($task['id']) ? (int) $task['id'] : 0;
        $projectId = isset($task['project_id']) ? (int) $task['project_id'] : 0;
        if ($projectId > 0 && !isset($this->columns[$projectId])) {
            $this->columns[$projectId] = $this->columnModel->getList($projectId);
        }

        $start = !empty($task['date_started']) ? $this->normalizeToDayStart((int) $task['date_started']) : $this->todayStart();
        $end = !empty($task['date_due']) ? $this->normalizeToDayStart((int) $task['date_due']) : ($start + 24 * 60 * 60); // Default to 1 day duration
        $title = isset($task['title']) && $task['title'] !== '' ? $task['title'] : t('Untitled');
        $priority = isset($task['priority']) ? (int) $task['priority'] : 0;
        $ownerId = isset($task['owner_id']) ? (int) $task['owner_id'] : 0;
        $categoryId = isset($task['category_id']) ? (int) $task['category_id'] : 0;
        $columnName = $task['column_name'] ?? '';

         // Check if task is a milestone
        $metadata = $taskId > 0 ? $this->taskMetadataModel->getAll($taskId) : array();
        $isMilestone = !empty($metadata['is_milestone']) && $metadata['is_milestone'] === '1';

        // Determine task type correctly
        $taskType = isset($metadata['task_type']) && $metadata['task_type'] !== '' 
            ? $metadata['task_type'] 
            : 'task';

        if ($isMilestone || $taskType === 'milestone') {
            $end = $start;
        } elseif ($end <= $start) {
            $end = $start + 24 * 60 * 60;
        }

        // Resolve sprint children
        $resolvedChildIds = $taskId > 0 ? $this->getChildrenIds($taskId) : array();
        if ($taskType === 'sprint') {
            $childTaskIds = $resolvedChildIds;
        } else {
            $childTaskIds = array();
        }

        // Get styling color
        $color = $isMilestone ? '#27ae60' : $this->getGroupFillColor($task);

        // Compute progress
        $progress = $this->getStoredProgress($task);
        if ($progress === null) {
            $progress = $this->calculateProgress($task);
        }

        // Prepare assignee & group fields
        $assignee = t('Unassigned');
        if ($ownerId > 0) {
            $owner = $this->userModel->getById($ownerId);
            if ($owner) {
                $assignee = !empty($owner['username']) ? $owner['username'] : ($owner['name'] ?? $assignee);
            }
        }

        $parentTaskId = $taskId > 0 ? (int) ($this->resolveParentId($taskId) ?? 0) : 0;
        $sprintId = isset($metadata['sprint_id']) ? (int) $metadata['sprint_id'] : 0;
        if ($sprintId === 0 && $parentTaskId > 0) {
            $parentMeta = $this->taskMetadataModel->getAll($parentTaskId);
            if (isset($parentMeta['task_type']) && $parentMeta['task_type'] === 'sprint') {
                $sprintId = $parentTaskId;
            }
        }

        
        return array(
            'id' => $taskId,
            'text' => $title,
            'start_date' => date('Y-m-d H:i', $start),
            'end_date' => date('Y-m-d H:i', $end),
            'duration' => $this->calculateDuration($start, $end),
            'progress' => $progress,
            'priority' => $this->mapPriority($priority),
            'color' => $color,
            'owner_id' => $ownerId,
            'effort_estimated' => isset($task['time_estimated']) ? (float) $task['time_estimated'] : 0.0,
            'effort_spent' => isset($task['time_spent']) ? (float) $task['time_spent'] : 0.0,
            'task_type' => $taskType,
            'child_tasks' => $childTaskIds,
            'sprint_id' => $sprintId,

        
            // make sure these exist for grouping:
            'assignee' => $assignee,
        
            // If your "Group" should be swimlane instead, use $task['swimlane_name'] here:
            'group' => $task['category_name'] ?? t('Ungrouped'),
        
            // Sprint commonly comes from metadata:
            'sprint' => isset($metadata['sprint']) && $metadata['sprint'] !== '' ? $metadata['sprint'] : t('No Sprint'),
        
            'column_title' => $columnName,
            'category_id' => $categoryId,
            'link' => $this->helper->url->href('TaskViewController', 'show', array(
                'project_id' => $projectId, 
                'task_id' => $taskId
            )),
            'readonly' => $this->isReadonly($task),
            'type' => $taskType === 'sprint' ? 'project' : (($isMilestone || $taskType === 'milestone') ? 'milestone' : 'task'),
            'is_milestone' => $isMilestone,
            'open' => true,
        
            // keep internal-link parent (we’ll still re-parent the top-level task under the group, subtasks stay under their task)
            'parent' => $parentTaskId,
        );        
    }

    /**
     * Format subtasks
     *
     * @access private
     * @param  array  $subTasks
     * @param  array  $parentTask
     * @return array
     */
    private function formatSubTasks(array $subTasks, array $parentTask, array &$seenIds)
    {
        $formattedSubTasks = array();

        foreach ($subTasks as $subTask) {
            $subTaskId = isset($subTask['id']) ? (int) $subTask['id'] : 0;
            if ($subTaskId <= 0) {
                continue;
            }
            // ✅ Skip completed subtasks (status == 2 means Done)
            if (isset($subTask['status']) && $subTask['status'] == 2) {
                continue;
            }

            // Kanboard subtasks don't have due_date, use current time as fallback
            $status = isset($subTask['status']) ? (int) $subTask['status'] : 0;
            $due_date = isset($subTask['due_date']) ? $subTask['due_date'] : null;
            $baseStart = $this->todayStart();
            $dueTimestamp = !empty($due_date) ? $this->normalizeToDayStart((int) $due_date) : null;
            $start = $dueTimestamp ? ($dueTimestamp - (3 * 24 * 60 * 60)) : $baseStart;
            $end = $dueTimestamp ?: ($baseStart + 24 * 60 * 60); // Default to 1 day duration

            $progress = $this->getSubtaskProgress(array('status' => $status));

            $subtaskKey = 'subtask_'.$subTaskId;
            if (!isset($seenIds[$subtaskKey])) {
                $formattedSubTasks[] = array(
                    'id' => $subtaskKey,
                    'text' => isset($subTask['title']) && $subTask['title'] !== '' ? $subTask['title'] : t('Untitled'),
                    'start_date' => date('Y-m-d H:i', $start),
                    'end_date' => date('Y-m-d H:i', $end),
                    'duration' => $this->calculateDuration($start, $end),
                    'progress' => $progress / 100,
                    'parent' => $parentTask['id'] ?? 0,
                    'type' => 'task',
                    'color' => $this->getSubtaskColor($subTask),
                    'readonly' => $this->isSubtaskReadonly($subTask),
                    'link' => $this->helper->url->href('TaskViewController', 'show', array(
                        'project_id' => $parentTask['project_id'] ?? 0, 
                        'task_id' => $parentTask['id'] ?? 0
                    )),
                );

                $seenIds[$subtaskKey] = true;
            }
        }

        return $formattedSubTasks;
    }

    /**
     * Calculate task duration in days
     *
     * @access private
     * @param  int $start
     * @param  int $end
     * @return int
     */
    private function calculateDuration($start, $end)
    {
        $diff = ceil(($end - $start) / (24 * 60 * 60));
        return max(1, $diff); // At least 1 day
    }

    private function todayStart()
    {
        return strtotime(date('Y-m-d 00:00'));
    }

    private function normalizeToDayStart($timestamp)
    {
        return strtotime(date('Y-m-d 00:00', (int) $timestamp));
    }

    /**
     * Calculate task progress percentage
     *
     * @access private
     * @param  array $task
     * @return float
     */
    private function calculateProgress(array $task)
    {
        $projectId = isset($task['project_id']) ? (int) $task['project_id'] : 0;
        if ($projectId <= 0 || !isset($this->columns[$projectId])) {
            return 0;
        }

        return $this->taskModel->getProgress($task, $this->columns[$projectId]) / 100;
    }

    /**
     * Get subtask progress
     *
     * @access private
     * @param  array $subtask
     * @return int
     */
    private function getSubtaskProgress(array $subtask)
    {
        $status = isset($subtask['status']) ? (int) $subtask['status'] : 0;
        switch ($status) {
            case 0: return 0;   // Todo
            case 1: return 50;  // In progress
            case 2: return 100; // Done
            default: return 0;
        }
    }

    /**
     * Map Kanboard priority to string
     *
     * @access private
     * @param  int $priority
     * @return string
     */
    private function mapPriority($priority)
    {
        switch ($priority) {
            case 3: return 'high';
            case 2: return 'medium';
            case 1: return 'low';
            default: return 'medium';
        }
    }

    /**
     * Get subtask color
     *
     * @access private
     * @param  array $subtask
     * @return string
     */
    private function getSubtaskColor(array $subtask)
    {
        $status = isset($subtask['status']) ? (int) $subtask['status'] : 0;
        switch ($status) {
            case 0: return '#bdc3c7'; // Todo - light gray
            case 1: return '#f39c12'; // In progress - orange
            case 2: return '#2ecc71'; // Done - green
            default: return '#ecf0f1';
        }
    }

    /**
     * Check if task should be readonly
     *
     * @access private
     * @param  array $task
     * @return bool
     */
    private function isReadonly(array $task)
    {
        return isset($task['is_active']) && $task['is_active'] == 0;
    }

    /**
     * Check if subtask should be readonly
     *
     * @access private
     * @param  array $subtask
     * @return bool
     */
    private function isSubtaskReadonly(array $subtask)
    {
        return isset($subtask['status']) && $subtask['status'] == 2; // Done
    }

    private function getExcludedColumns(): array
    {
        if ($this->excludedColumns !== null) {
            return $this->excludedColumns;
        }

        $raw = trim((string) $this->configModel->get('dhtmlgantt_excluded_columns', ''));
        if ($raw === '') {
            $this->excludedColumns = array();
            return $this->excludedColumns;
        }

        $parts = array_filter(array_map('trim', explode(',', $raw)), function ($value) {
            return $value !== '';
        });

        $this->excludedColumns = array_map('strtolower', $parts);
        return $this->excludedColumns;
    }

    private function getGroupingSeed(): int
    {
        return -1 * (int) round(microtime(true) * 1000);
    }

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

        $row = $this->db->table('links')->eq('label', $fallbackLabel)->findOne();
        $resolvedId = $row ? (int) $row['id'] : 0;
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

    /**
     * Build taskId -> parentTaskId map using internal links
     * Parent is detected from configured link IDs.
     *
     * @param int[] $taskIds
     * @return array<int,int|null>
     */
    private function buildParentMap(array $taskIds): array
    {
        if (empty($taskIds)) return [];

        $taskIdSet = array_flip($taskIds);
        $linkIds = $this->getLinkIds();
        $parentLinkId = (int) $linkIds['parent'];
        $childLinkId = (int) $linkIds['child'];

        $rows = $this->db->table('task_has_links')
            ->join('links', 'id', 'link_id') // links.id = task_has_links.link_id
            ->columns(
                'task_has_links.link_id',
                'task_has_links.task_id',
                'task_has_links.opposite_task_id'
            )
            ->in('task_has_links.task_id', $taskIds)
            ->findAll();

        $parent = [];

        foreach ($rows as $r) {
            $linkId = (int) ($r['link_id'] ?? ($r['task_has_links.link_id'] ?? 0));
            $left  = (int)($r['task_id'] ?? ($r['task_has_links.task_id'] ?? 0));
            $right = (int)($r['opposite_task_id'] ?? ($r['task_has_links.opposite_task_id'] ?? 0));

            if ($childLinkId && $linkId === $childLinkId) {
                // left (child) -> right (parent)
                if (isset($taskIdSet[$left])) $parent[$left] = $right;
            } elseif ($parentLinkId && $linkId === $parentLinkId) {
                // left (parent) -> right (child)
                if (isset($taskIdSet[$right])) $parent[$right] = $left;
            }
        }

        // tasks without an entry are top-level parents; represent as null
        foreach ($taskIds as $id) {
            if (!array_key_exists($id, $parent)) $parent[$id] = null;
        }

        return $parent;
    }

    /** Return true if an arrow between A and B is allowed per “same-level only” rules */
    private function sameLevelAllowed(?int $parentA, ?int $parentB): bool
    {
        // both are top-level parents
        if ($parentA === null && $parentB === null) return true;
        // both are children of the same parent
        if ($parentA !== null && $parentA === $parentB) return true;
        // otherwise, cross-level — block
        return false;
    }

    private function formatLinks(array $tasks)
    {
        $links = array();
    
        $taskIds = array();
        foreach ($tasks as $task) {
            $taskId = isset($task['id']) ? (int) $task['id'] : 0;
            if ($taskId > 0) {
                $taskIds[$taskId] = $taskId;
            }
        }
        $taskIds = array_values($taskIds);
        if (empty($taskIds)) return $links;
    
        $taskIdSet  = array_flip($taskIds);
        $parentMap  = $this->buildParentMap($taskIds);
    
        // Pull dependency links (blocks / is blocked by)
        $linkIds = $this->getLinkIds();
        $blocksLinkId = (int) $linkIds['blocks'];
        $blockedByLinkId = (int) $linkIds['blocked_by'];

        $rows = $this->db->table('task_has_links')
            ->join('links', 'id', 'link_id')
            ->columns(
                'task_has_links.id',
                'task_has_links.link_id',
                'task_has_links.task_id',
                'task_has_links.opposite_task_id'
            )
            ->in('task_has_links.task_id', $taskIds)
            ->findAll();
    
        foreach ($rows as $r) {
            $left   = (int) ( $r['task_id']          ?? ($r['task_has_links.task_id'] ?? 0) );
            $right  = (int) ( $r['opposite_task_id'] ?? ($r['task_has_links.opposite_task_id'] ?? 0) );
            $linkId = (int) ( $r['link_id']          ?? ($r['task_has_links.link_id'] ?? 0) );
            $rowId  = (int) ( $r['id']               ?? ($r['task_has_links.id'] ?? 0) );
    
            if ($left === 0 || $right === 0) continue;
            if (!isset($taskIdSet[$right]))   continue;
    
            // Map to FS
            if ($blocksLinkId && $linkId === $blocksLinkId) {
                $source = $left;  $target = $right;
            } elseif ($blockedByLinkId && $linkId === $blockedByLinkId) {
                $source = $right; $target = $left;
            } else {
                continue; // ignore non-dependency relations
            }
    
            // Enforce “same level only”: siblings or both top-level
            $parentA = $parentMap[$source] ?? null;
            $parentB = $parentMap[$target] ?? null;
            if (!$this->sameLevelAllowed($parentA, $parentB)) continue;
    
            $links[] = array(
                'id'     => $rowId,
                'source' => $source,
                'target' => $target,
                'type'   => '0', // FS
            );
        }
    
        return $links;
    }

    /**
     * Resolve a task's parent task id using internal links.
     * Returns int parent id, or null if top-level (no parent found).
     */
    private function resolveParentId(int $taskId): ?int
    {
        $linkIds = $this->getLinkIds();
        $parentLinkId = (int) $linkIds['parent'];
        $childLinkId = (int) $linkIds['child'];

        // Case 1: row says "task_id (child) is a child of opposite_task_id (parent)"
        $rows = $this->db->table('task_has_links')
            ->join('links', 'id', 'link_id')
            ->columns('task_has_links.link_id', 'task_has_links.task_id', 'task_has_links.opposite_task_id')
            ->eq('task_has_links.task_id', $taskId)
            ->findAll();

        foreach ($rows as $r) {
            $linkId = (int) ($r['link_id'] ?? ($r['task_has_links.link_id'] ?? 0));
            if ($childLinkId && $linkId === $childLinkId) {
                return (int) ($r['opposite_task_id'] ?? ($r['task_has_links.opposite_task_id'] ?? 0)) ?: null;
            }
        }

        // Case 2: inverse row says "task_id (parent) is a parent of opposite_task_id (child == current task)"
        $rows = $this->db->table('task_has_links')
            ->join('links', 'id', 'link_id')
            ->columns('task_has_links.link_id', 'task_has_links.task_id', 'task_has_links.opposite_task_id')
            ->eq('task_has_links.opposite_task_id', $taskId)
            ->findAll();

        foreach ($rows as $r) {
            $linkId = (int) ($r['link_id'] ?? ($r['task_has_links.link_id'] ?? 0));
            if ($parentLinkId && $linkId === $parentLinkId) {
                return (int) ($r['task_id'] ?? ($r['task_has_links.task_id'] ?? 0)) ?: null;
            }
        }

        return null; // top-level if we didn't find a parent link
    }

    /**
     * Get IDs of tasks linked as children to the given parent task.
     * Uses Kanboard internal links with labels "is a parent of" / "is a child of".
     *
     * @param int $parentId
     * @return int[]
     */
    private function getChildrenIds(int $parentId): array
    {
        $childIds = [];
        $linkIds = $this->getLinkIds();
        $parentLinkId = (int) $linkIds['parent'];
        $childLinkId = (int) $linkIds['child'];

        // Direct links where this task is recorded as the parent (task_id)
        $rows = $this->db->table('task_has_links')
            ->join('links', 'id', 'link_id')
            ->columns('task_has_links.link_id', 'task_has_links.task_id', 'task_has_links.opposite_task_id')
            ->eq('task_has_links.task_id', $parentId)
            ->findAll();

        foreach ($rows as $row) {
            $linkId = (int) ($row['link_id'] ?? ($row['task_has_links.link_id'] ?? 0));
            if ($parentLinkId && $linkId === $parentLinkId) {
                $childId = (int) ($row['opposite_task_id'] ?? ($row['task_has_links.opposite_task_id'] ?? 0));
                if ($childId > 0) {
                    $childIds[$childId] = $childId;
                }
            }
        }

        // Inverse links where this task is recorded as the parent (opposite_task_id)
        $rows = $this->db->table('task_has_links')
            ->join('links', 'id', 'link_id')
            ->columns('task_has_links.link_id', 'task_has_links.task_id', 'task_has_links.opposite_task_id')
            ->eq('task_has_links.opposite_task_id', $parentId)
            ->findAll();

        foreach ($rows as $row) {
            $linkId = (int) ($row['link_id'] ?? ($row['task_has_links.link_id'] ?? 0));
            if ($childLinkId && $linkId === $childLinkId) {
                $childId = (int) ($row['task_id'] ?? ($row['task_has_links.task_id'] ?? 0));
                if ($childId > 0) {
                    $childIds[$childId] = $childId;
                }
            }
        }

        return array_values($childIds);
    }

    /**
     * Get stored progress from metadata (if manually set in Gantt)
     *
     * @access private
     * @param  array $task
     * @return float|null Returns progress value (0-1) or null if not set
     */
    private function getStoredProgress(array $task)
    {
        if (!isset($task['id'])) {
            return null;
        }
        $metadata = $this->taskMetadataModel->getAll($task['id']);
        if (isset($metadata['gantt_progress']) && $metadata['gantt_progress'] !== '') {
            // Convert 0-100 to 0-1 range for DHTMLX Gantt
            return (float) $metadata['gantt_progress'] / 100;
        }
        return null;
    }

    /**
     * Get group-based fill color for task bar
     * Uses task's CATEGORY color from Kanboard
     * 
     * @access private
     * @param  array $task
     * @return string Hex color code with # prefix
     */
    private function getGroupFillColor(array $task)
    {
        // ✅ Use task's CATEGORY color from Kanboard (actual assigned color)
        if (!empty($task['category_id'])) {
            $category = $this->categoryModel->getById($task['category_id']);
            if ($category && !empty($category['color_id'])) {
                // Get the actual color assigned to this category in Kanboard
                $color = $this->colorModel->getColorProperties($category['color_id']);
                if (isset($color['background']) && $color['background'] !== '') {
                    return $color['background'];
                }
            }
        }
        
        // Default light gray for tasks without category or category color
        return '#bdc3c7';
    }

}
