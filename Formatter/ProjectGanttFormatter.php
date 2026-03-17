<?php

namespace Kanboard\Plugin\DhtmlGantt\Formatter;

use Kanboard\Core\Base;

/**
 * Project Gantt Formatter
 *
 * KB_Backend_Formatter
 *   - Aggregates project task data into the simple `data` + `links`
 *     structure used by the project-level Gantt view.
 *
 * KB_Task_Dependencies
 *   - Formats dependency links between tasks for the project Gantt.
 *
 * See KB_COMMENT_TABLE.md for a full description of the KB_* tags used
 * across this plugin.
 *
 * @package Kanboard\Plugin\DhtmlGantt\Formatter
 * @author  Your Name
 */
class ProjectGanttFormatter extends Base
{
    private $linkIdCache = [];

    /**
     * Format tasks for DHtmlX Gantt
     *
     * @param array $tasks
     * @return array
     */
    public function formatTasks(array $tasks)
    {
        $gantt_tasks = array();
        $gantt_links = array();
        
        foreach ($tasks as $task) {
            $taskId = isset($task['id']) ? (int) $task['id'] : 0;
            if ($taskId <= 0) {
                continue;
            }
            $gantt_tasks[] = $this->formatTask($task);
        }
        
        // Get task dependencies/links
        $gantt_links = $this->formatLinks($tasks);
        
        return array(
            'data' => $gantt_tasks,
            'links' => $gantt_links
        );
    }

    /**
     * Format a single task for DHtmlX Gantt
     *
     * @param array $task
     * @return array
     */
    private function formatTask(array $task)
    {
        $taskId = isset($task['id']) ? (int) $task['id'] : 0;
        $projectId = isset($task['project_id']) ? (int) $task['project_id'] : 0;
        $title = isset($task['title']) && $task['title'] !== '' ? $task['title'] : t('Untitled');
        $startTimestamp = !empty($task['date_started']) ? (int) $task['date_started'] : strtotime(date('Y-m-d 00:00'));
        $startTimestamp = strtotime(date('Y-m-d 00:00', $startTimestamp));
        $start_date = date('Y-m-d H:i', $startTimestamp);
            
        $duration = $this->calculateDuration($task);
        
        // Get assignee name (prefer full name, fallback to username)
        $assignee = '';
        $ownerId = isset($task['owner_id']) ? (int) $task['owner_id'] : 0;
        if ($ownerId > 0) {
            $user = $this->userModel->getById($ownerId);
            if ($user) {
                $assignee = !empty($user['name']) ? $user['name'] : ($user['username'] ?? '');
            }
        }
        
        // Check if task is a milestone
        $metadata = $taskId > 0 ? $this->taskMetadataModel->getAll($taskId) : array();
        $isMilestone = !empty($metadata['is_milestone']) && $metadata['is_milestone'] === '1';
        
        // Override color for milestones to green
        $color = $isMilestone ? '#27ae60' : $this->getTaskColor($task);
        
        return array(
            'id' => $taskId,
            'text' => $title,
            'start_date' => $start_date,
            'duration' => $duration,
            'progress' => $this->calculateProgress($task),
            'priority' => $this->mapPriority($task['priority'] ?? 0),
            'color' => $color,
            'owner_id' => $ownerId,
            'assignee' => $assignee,
            'category_id' => $task['category_id'] ?? 0,
            'swimlane_id' => $task['swimlane_id'] ?? 0,
            'column_id' => $task['column_id'] ?? 0,
            'type' => $isMilestone ? 'milestone' : 'task',
            'is_milestone' => $isMilestone,
            'open' => true,
            'readonly' => $this->isReadonly($task),
            'parent' => $taskId > 0 ? (int) ($this->resolveParentId($taskId) ?? 0) : 0,
        );
    }

    /**
     * Calculate task duration in days
     *
     * @param array $task
     * @return int
     */
    private function calculateDuration(array $task)
    {
        if (empty($task['date_started']) || empty($task['date_due'])) {
            return 1; // Default 1 day
        }
        
        $start = new \DateTime();
        $start->setTimestamp($task['date_started']);
        
        $end = new \DateTime();
        $end->setTimestamp($task['date_due']);
        
        $diff = $end->diff($start);
        return max(1, $diff->days + 1); // At least 1 day
    }

    /**
     * Calculate task progress percentage
     *
     * @param array $task
     * @return float
     */
    private function calculateProgress(array $task)
    {
        // Calculate based on completed subtasks or time spent
        if (!empty($task['time_spent']) && !empty($task['time_estimated'])) {
            return min(1.0, $task['time_spent'] / $task['time_estimated']);
        }
        
        // Default progress based on column position
        if (empty($task['project_id'])) {
            return 0;
        }
        $columns = $this->columnModel->getList($task['project_id']);
        $column_position = 0;
        $total_columns = count($columns);
        
        foreach ($columns as $index => $column) {
            if ($column['id'] == $task['column_id']) {
                $column_position = $index + 1;
                break;
            }
        }
        
        return $total_columns > 0 ? ($column_position / $total_columns) : 0;
    }

    /**
     * Map Kanboard priority to DHtmlX format
     *
     * @param int $priority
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
     * Get task color based on category or priority
     *
     * @param array $task
     * @return string
     */
    private function getTaskColor(array $task)
    {
        // Use category color if available
        if (!empty($task['category_id'])) {
            $category = $this->categoryModel->getById($task['category_id']);
            if (!empty($category['color_id'])) {
                $color = $this->colorModel->getColorProperties($category['color_id']);
                if (isset($color['background']) && $color['background'] !== '') {
                    return $color['background'];
                }
            }
        }
        
        // Default colors based on priority
        switch ($task['priority'] ?? 0) {
            case 3: return '#e74c3c'; // High priority - red
            case 2: return '#f39c12'; // Medium priority - orange  
            case 1: return '#3498db'; // Low priority - blue
            default: return '#f39c12'; // Legacy fallback - medium
        }
    }

    /**
     * Check if task should be readonly
     *
     * @param array $task
     * @return bool
     */
    private function isReadonly(array $task)
    {
        // Make completed tasks readonly
        return isset($task['is_active']) && $task['is_active'] == 0;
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


    /**
     * Format task dependencies/links (alias-free for PicoDb/SQLite)
     *
     * @param array $tasks
     * @return array
     */
    private function formatLinks(array $tasks)
    {
        $links = array();
        if (empty($tasks)) return $links;

        $taskIds = array();
        foreach ($tasks as $t) {
            $id = isset($t['id']) ? (int) $t['id'] : 0;
            if ($id > 0) {
                $taskIds[] = $id;
            }
        }
        if (empty($taskIds)) return $links;
        $taskSet  = array_flip($taskIds);
        $parentMap = $this->buildParentMap($taskIds);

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
            if (!isset($taskSet[$right]))     continue;

            if ($blocksLinkId && $linkId === $blocksLinkId) {
                $source = $left;  $target = $right;
            } elseif ($blockedByLinkId && $linkId === $blockedByLinkId) {
                $source = $right; $target = $left;
            } else {
                continue;
            }

            $parentA = $parentMap[$source] ?? null;
            $parentB = $parentMap[$target] ?? null;
            if (!$this->sameLevelAllowed($parentA, $parentB)) continue;

            $links[] = array(
                'id'     => $rowId,
                'source' => $source,
                'target' => $target,
                'type'   => '0',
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

}
