/*
 * DHtmlX Gantt Initialization Script for Kanboard
 *
 * TABLE OF CONTENTS (search for the KB_* tags below):
 *
 * KB_Init_Core
 *   - Base gantt config, columns, templates, lightbox layout, and
 *     overall initialization flow.
 *
 * KB_Lightbox_UI
 *   - Lightbox sections and UI wiring: type selector, sprint selector,
 *     task multi-select, and "View in Kanboard" button.
 *
 * KB_Sprints_Logic
 *   - Sprint creation, inline sprint flow, sprint child task management,
 *     and sprint duration recalculation.
 *
 * KB_Task_Types
 *   - Preserving and mapping task_type (task / milestone / sprint) on
 *     the frontend and when saving to Kanboard.
 *
 * KB_Task_Dependencies
 *   - Dependency rules, link creation/removal, move-with-dependencies
 *     behavior, and arrow head styling.
 *
 * KB_Zoom_And_Views
 *   - Zoom buttons, Day/Week/Month modes, smart fit-to-screen, and
 *     persistence of zoom/view settings across reloads.
 *
 * KB_Workload_Busyness
 *   - Workload panel, workload/busyness calculations, and the visual
 *     borders that show busyness on task bars.
 *
 * KB_Grouping_Assignee / KB_Grouping_Category / KB_Grouping_Sprint
 *   - Group-by utilities and data shaping for assignee, category, and
 *     sprint grouping modes.
 *
 * KB_DarkMode_Styling
 *   - Dark/bright mode toggle behavior and theme-specific styling
 *     (including arrow colors).
 *
 * KB_Interactive_Schedule
 *   - User experience upgrades: tooltips, context menu, keyboard
 *     shortcuts, and other interactive helpers.
 *
 * KB_CSP_And_Assets
 *   - Notes about how this script is loaded alongside the DHTMLX
 *     library and CSS override layers. See KB_COMMENT_TABLE.md for a
 *     full KB_* index used across the plugin.
 */

// ===== KB_Lightbox_UI: Global state used by lightbox helpers and sprint selector =====

// Store users and categories data globally (defined early)
window.projectUsers = [];
window.projectCategories = [];  // Categories from Kanboard (previously groups)
window.groupMemberMap = {};  // Keep for backward compatibility with cascading logic
window.projectSprints = [];  // Available sprint records for sprint selector
window.__sprintShortcutMode = false;
window.__inlineSprintFlow = null;

var ganttI18nCache = null;
function getGanttI18n() {
    if (ganttI18nCache) {
        return ganttI18nCache;
    }
    var container = document.getElementById('dhtmlx-gantt-chart');
    if (!container) {
        return {};
    }
    var raw = container.getAttribute('data-i18n') || '';
    if (!raw) {
        return {};
    }
    try {
        ganttI18nCache = JSON.parse(raw) || {};
    } catch (err) {
        ganttI18nCache = {};
    }
    return ganttI18nCache;
}

// Helper to get user label by ID from projectUsers
function getUserLabelById(userId) {
    var defaultLabel = getGanttI18n().unassigned || '';
    var id = parseInt(userId, 10) || 0;
    if (id === 0) {
        return defaultLabel;
    }
    var users = window.projectUsers || [];
    for (var i = 0; i < users.length; i++) {
        var entry = users[i] || {};
        if (parseInt(entry.key, 10) === id) {
            return entry.label || defaultLabel;
        }
    }
    return defaultLabel;
}

// Helper function to get days in a month (handles leap years)
function getDaysInMonth(year, month) {
    // month is 0-indexed (0 = January, 11 = December)
    return new Date(year, month + 1, 0).getDate();
}

// Setup date validation for lightbox time selects
function setupDateValidation(retryCount) {
    retryCount = retryCount || 0;
    var lightbox = document.querySelector('.gantt_cal_light');
    if (!lightbox && retryCount < 10) {
        setTimeout(function() {
            setupDateValidation(retryCount + 1);
        }, 50);
        return;
    }
    if (!lightbox) {
        return;
    }

    // Find the time section - DHTMLX Gantt creates .gantt_time_selects containers
    var timeSelects = lightbox.querySelectorAll('.gantt_time_selects, .gantt_cal_larea .gantt_section_time');
    
    if (timeSelects.length === 0) {
        // Fallback: look for date selects directly
        var allSelects = lightbox.querySelectorAll('select');
        // Group selects by their container to handle start/end dates
        setupDateSelectValidation(lightbox);
        return;
    }
    
    timeSelects.forEach(function(container) {
        setupDateSelectValidation(container);
    });
}

function setupDateSelectValidation(container) {
    // Find all select elements in the container
    var selects = container.querySelectorAll('select');
    
    // DHTMLX Gantt time section typically has selects in order:
    // [day, month, year, hour, minute] for start, then same for end (if duration type)
    // Or it may use named/titled selects
    
    // Look for month selects (usually have 12 options for months)
    var dateGroups = [];
    var currentGroup = { day: null, month: null, year: null };
    var monthOptionCount = [12, 13]; // Some have 12, some have 13 (0-indexed)
    
    selects.forEach(function(select, index) {
        var optionCount = select.options.length;
        
        // Try to identify the select type by option count and values
        if (optionCount >= 28 && optionCount <= 31) {
            // Likely a day select (28-31 days)
            if (currentGroup.day) {
                // Start a new group
                dateGroups.push(currentGroup);
                currentGroup = { day: null, month: null, year: null };
            }
            currentGroup.day = select;
        } else if (optionCount === 12 || optionCount === 13) {
            // Likely a month select
            currentGroup.month = select;
        } else if (optionCount >= 2 && optionCount <= 20) {
            // Check if values look like years (4 digits starting with 19 or 20)
            var firstValue = select.options[0] ? select.options[0].value : '';
            if (/^(19|20)\d{2}$/.test(firstValue)) {
                currentGroup.year = select;
            }
        }
    });
    
    // Push the last group
    if (currentGroup.day || currentGroup.month || currentGroup.year) {
        dateGroups.push(currentGroup);
    }
    
    // Set up validation for each date group
    dateGroups.forEach(function(group) {
        if (group.day && group.month) {
            setupDateGroupValidation(group);
        }
    });
}

function setupDateGroupValidation(group) {
    var daySelect = group.day;
    var monthSelect = group.month;
    var yearSelect = group.year;
    
    // Skip if already set up
    if (daySelect.dataset.dateValidationSetup === 'true') {
        return;
    }
    daySelect.dataset.dateValidationSetup = 'true';
    
    function updateDayOptions() {
        var month = parseInt(monthSelect.value, 10);
        var year = yearSelect ? parseInt(yearSelect.value, 10) : new Date().getFullYear();
        
        // Handle different month value formats (0-indexed vs 1-indexed, or month names)
        // DHTMLX typically uses 0-indexed months
        if (isNaN(month)) {
            // Month might be a name, find the index
            var monthIndex = Array.prototype.findIndex.call(monthSelect.options, function(opt) {
                return opt.selected;
            });
            month = monthIndex >= 0 ? monthIndex : 0;
        }
        
        var daysInMonth = getDaysInMonth(year, month);
        var currentDay = parseInt(daySelect.value, 10);
        
        // Store current options format
        var firstOption = daySelect.options[0];
        var isZeroPadded = firstOption && firstOption.text.length === 2 && firstOption.text[0] === '0';
        var valueOffset = firstOption ? parseInt(firstOption.value, 10) : 1;
        
        // Get the current number of options
        var currentMaxDay = daySelect.options.length;
        
        if (currentMaxDay === daysInMonth) {
            // Already correct
            return;
        }
        
        // Remember selected value
        var selectedValue = daySelect.value;
        
        // Rebuild day options
        daySelect.innerHTML = '';
        for (var d = 1; d <= daysInMonth; d++) {
            var option = document.createElement('option');
            option.value = d;
            option.textContent = isZeroPadded && d < 10 ? '0' + d : String(d);
            daySelect.appendChild(option);
        }
        
        // Restore selected value if valid, otherwise select last day
        if (parseInt(selectedValue, 10) <= daysInMonth) {
            daySelect.value = selectedValue;
        } else {
            daySelect.value = daysInMonth;
        }
    }
    
    // Initial update
    updateDayOptions();
    
    // Add event listeners
    monthSelect.addEventListener('change', updateDayOptions);
    if (yearSelect) {
        yearSelect.addEventListener('change', updateDayOptions);
    }
}

// ===== KB_Sprints_Logic: Sprint selector in lightbox =====
function setupSprintSelector(retryCount) {
    retryCount = retryCount || 0;
    var lightbox = document.querySelector('.gantt_cal_light');
    if (!lightbox && retryCount < 10) {
        setTimeout(function() {
            setupSprintSelector(retryCount + 1);
        }, 50);
        return;
    }
    if (!lightbox) {
        return;
    }

    var sprintSelect = lightbox.querySelector('select[title="sprint"]');
    if (!sprintSelect) {
        if (retryCount < 10) {
            setTimeout(function() {
                setupSprintSelector(retryCount + 1);
            }, 50);
        }
        return;
    }

    var sprintOptions = getSprintOptionsForSelect();
    var shouldRebuild = sprintSelect.options.length !== sprintOptions.length;
    if (!shouldRebuild) {
        var existingOptions = Array.prototype.map.call(sprintSelect.options, function(opt) {
            return opt.value + '|' + opt.textContent;
        }).join(',');
        var desiredOptions = sprintOptions.map(function(opt) {
            return String(opt.key) + '|' + opt.label;
        }).join(',');
        shouldRebuild = existingOptions !== desiredOptions;
    }
    if (shouldRebuild) {
        sprintSelect.innerHTML = '';
        sprintOptions.forEach(function(opt) {
            var option = document.createElement('option');
            option.value = opt.key;
            option.textContent = opt.label;
            sprintSelect.appendChild(option);
        });
    }

    var taskId = gantt.getSelectedId();
    var task = taskId ? gantt.getTask(taskId) : null;
    var defaultSprintId = resolveSprintSelectionForTask(task);
    sprintSelect.value = String(defaultSprintId);
    if (task) {
        task.sprint_id = defaultSprintId;
    }

    sprintSelect.onchange = function() {
        var selectedId = parseInt(this.value, 10) || 0;
        var currentTaskId = gantt.getSelectedId();
        var currentTask = currentTaskId ? gantt.getTask(currentTaskId) : null;
        if (currentTask) {
            currentTask.sprint_id = selectedId;
            if (selectedId > 0) {
                currentTask.parent = selectedId;
            } else if (currentTask.parent && gantt.isTaskExists(currentTask.parent)) {
                var parentTask = gantt.getTask(currentTask.parent);
                if (isSprintTask(parentTask)) {
                    currentTask.parent = 0;
                }
            }
        }
    };

    var selectContainer = sprintSelect.closest('.gantt_cal_ltext') || sprintSelect.parentElement;
    if (selectContainer) {
        var existingCreateLink = selectContainer.querySelector('.gantt-sprint-create-link');
        if (existingCreateLink && existingCreateLink.parentNode) {
            existingCreateLink.parentNode.removeChild(existingCreateLink);
        }
    }
}

function flushLightboxValuesToTask(taskId) {
    if (!taskId || typeof gantt === 'undefined' || !gantt.isTaskExists(taskId)) {
        return;
    }
    var task = gantt.getTask(taskId);
    (gantt.config.lightbox.sections || []).forEach(function(section) {
        var ctrl = gantt.getLightboxSection(section.name);
        if (!ctrl || typeof ctrl.getValue !== 'function') {
            return;
        }
        var value;
        try {
            value = ctrl.getValue();
        } catch (err) {
            console.warn('Unable to read value for section', section.name, err);
            return;
        }

        if (section.name === 'time' && value) {
            if (value.start_date) task.start_date = value.start_date;
            if (value.end_date) task.end_date = value.end_date;
            if (typeof value.duration !== 'undefined') {
                task.duration = value.duration;
            }
            return;
        }

        if (section.name === 'tasks') {
            task.child_tasks = value || [];
            return;
        }

        if (section.map_to) {
            task[section.map_to] = value;
        }
    });
    gantt.updateTask(taskId);
}

function captureInlineTaskSnapshot(task) {
    if (!task) return null;
    return {
        text: task.text,
        start_date: task.start_date ? new Date(task.start_date) : null,
        end_date: task.end_date ? new Date(task.end_date) : null,
        duration: task.duration,
        priority: task.priority,
        owner_id: task.owner_id,
        category_id: task.category_id,
        task_type: task.task_type,
        type: task.type,
        is_milestone: hasMilestoneFlag(task.is_milestone),
        child_tasks: (task.child_tasks || []).slice(),
        assignee: task.assignee,
        parent: task.parent || 0,
        color: task.color,
        // progress: task.progress || 0,
        sprint_id: task.sprint_id || 0
    };
}

function restoreInlineTaskSnapshot(snapshot) {
    if (!snapshot || typeof gantt === 'undefined') {
        return null;
    }
    var data = {
        text: snapshot.text,
        start_date: snapshot.start_date ? new Date(snapshot.start_date) : (snapshot.end_date ? new Date(snapshot.end_date) : new Date()),
        duration: snapshot.duration,
        priority: snapshot.priority,
        owner_id: snapshot.owner_id,
        category_id: snapshot.category_id,
        task_type: snapshot.task_type || 'task',
        type: snapshot.type || 'task',
        is_milestone: snapshot.is_milestone,
        child_tasks: (snapshot.child_tasks || []).slice(),
        assignee: snapshot.assignee,
        color: snapshot.color,
        // progress: snapshot.progress || 0,
        sprint_id: snapshot.sprint_id || 0
    };
    if (snapshot.end_date) {
        data.end_date = new Date(snapshot.end_date);
    }
    var parentId = snapshot.parent || 0;
    var newId = gantt.addTask(data, parentId);
    gantt.selectTask(newId);
    if (snapshot.is_milestone) {
        var newTask = gantt.getTask(newId);
        normalizeMilestoneTask(newTask);
        gantt.updateTask(newId);
    }
    return newId;
}

function ensureInlineOriginTask(flow) {
    if (!flow) {
        return null;
    }
    if (flow.returnTaskId && gantt.isTaskExists(flow.returnTaskId)) {
        return flow.returnTaskId;
    }
    if (!flow.taskSnapshot) {
        return null;
    }
    var restoredId = restoreInlineTaskSnapshot(flow.taskSnapshot);
    flow.returnTaskId = restoredId;
    return restoredId;
}

// ===== KB_Sprints_Logic: Inline sprint creation flow =====
function beginInlineSprintCreation() {
    if (typeof gantt === 'undefined') return;
    var state = gantt.getState ? gantt.getState() : null;
    var originTaskId = state && state.lightbox ? state.lightbox : gantt.getSelectedId();
    if (!originTaskId || !gantt.isTaskExists(originTaskId)) {
        console.warn('No active task selected for sprint assignment.');
        return;
    }

    flushLightboxValuesToTask(originTaskId);
    var originTask = gantt.getTask(originTaskId);
    
    // Check if this is a new task being created (temp ID)
    var isNewTask = String(originTaskId).indexOf('$') === 0 || 
                    (typeof originTaskId === 'number' && originTaskId < 0);
    
    // For new tasks, ensure task_type is 'task' (user might have changed dropdown to see sprint options)
    if (isNewTask && originTask.task_type === 'sprint') {
        originTask.task_type = 'task';
        originTask.type = 'task';
    }
    
    var snapshot = captureInlineTaskSnapshot(originTask);
    // Force snapshot task_type to 'task' for new tasks (they're creating a task, not a sprint)
    if (isNewTask) {
        snapshot.task_type = 'task';
        snapshot.type = 'task';
    }

    var i18n = getGanttI18n();
    var sprintData = {
        text: i18n.new_sprint || '',
        task_type: 'sprint',
        type: 'project',
        color: '#9b59b6',
        owner_id: 0,
        category_id: 0,
        child_tasks: [],
        assignee: i18n.unassigned || ''
    };

    // Set flag to prevent onAfterLightbox from finalizing during transition
    window.__inlineSprintFlowStarting = true;
    
    window.__inlineSprintFlow = {
        returnTaskId: originTaskId,
        sprintTempId: null,
        sprintRealId: null,
        taskSnapshot: snapshot,
        pendingSprintId: null,
        pendingSprintName: null,
        sprintSaved: false  // Track if user saved (vs cancelled) the sprint
    };
    
    gantt.hideLightbox();

    var sprintId = gantt.createTask(sprintData, 0, 0);
    window.__inlineSprintFlow.sprintTempId = sprintId;
    
    // Clear the starting flag now that sprint is created
    window.__inlineSprintFlowStarting = false;
    
    gantt.showLightbox(sprintId);
}

// ===== KB_Sprints_Logic: Finalize inline sprint creation =====
function finalizeInlineSprintFlow(closedTaskId, opts) {
    var flow = window.__inlineSprintFlow;
    if (!flow) return false;
    
    
    // Check if the sprint was saved (flag set in onLightboxSave)
    var sprintWasSaved = flow.sprintSaved === true;
    
    if (!sprintWasSaved && flow.sprintTempId) {
        // Sprint was cancelled - delete the temporary sprint task
        
        // Try to delete by temp ID (don't send to server since it was never saved)
        if (gantt.isTaskExists(flow.sprintTempId)) {
            try {
                // Use silent delete to avoid server call
                gantt.silent(function() {
                    gantt.deleteTask(flow.sprintTempId);
                });
            } catch (e) {
                console.warn('Could not delete temp sprint task:', e);
            }
        }
    } else if (sprintWasSaved) {
    }

    var restoredId = ensureInlineOriginTask(flow);
    
    if (restoredId && gantt.isTaskExists(restoredId)) {
        var restoredTask = gantt.getTask(restoredId);
        
        // ALWAYS reset to 'task' type when returning from inline sprint creation
        restoredTask.task_type = 'task';
        restoredTask.type = 'task';
        restoredTask.is_milestone = false;
        
        // Check if we have a pending sprint assignment from the async callback
        var pendingAssignment = window.__pendingSprintIdForTask;
        if (pendingAssignment && String(pendingAssignment.taskId) === String(restoredId) && pendingAssignment.sprintId) {
            restoredTask.sprint_id = pendingAssignment.sprintId;
            restoredTask.parent = pendingAssignment.sprintId;
            // DON'T clear the pending assignment yet - let resolveSprintSelectionForTask use it
            // window.__pendingSprintIdForTask = null;
        }
        
        gantt.updateTask(restoredId);
        
        // Store the task ID so we can force the type dropdown after lightbox opens
        var taskIdToRestore = restoredId;
        
        // Clear flow before showing lightbox to prevent re-triggering
        window.__inlineSprintFlow = null;
        
        // Set a flag so setupLightboxFieldToggle knows to force 'task' type
        window.__forceTaskTypeOnNextLightbox = true;
        
        // Delay opening the lightbox to give async sprint creation time to complete
        // Reset the completion flag
        window.__inlineSprintCreationComplete = false;
        
        var openLightboxForTask = function() {
            // Check again for pending assignment (in case async just completed)
            var pendingAssignment2 = window.__pendingSprintIdForTask;
            if (pendingAssignment2 && String(pendingAssignment2.taskId) === String(taskIdToRestore) && pendingAssignment2.sprintId) {
                if (gantt.isTaskExists(taskIdToRestore)) {
                    var task = gantt.getTask(taskIdToRestore);
                    task.sprint_id = pendingAssignment2.sprintId;
                    task.parent = pendingAssignment2.sprintId;
                }
            }
            
            
            // IMPORTANT: Explicitly select the task before showing lightbox
            gantt.selectTask(taskIdToRestore);
            gantt.showLightbox(taskIdToRestore);
        };
        
        // Wait for sprint creation to complete (max 2 seconds)
        var waitCount = 0;
        var maxWait = 20; // 20 * 100ms = 2 seconds max
        var waitForSprint = function() {
            waitCount++;
            if (window.__inlineSprintCreationComplete || waitCount >= maxWait) {
                openLightboxForTask();
            } else {
                setTimeout(waitForSprint, 100);
            }
        };
        
        // Start waiting
        setTimeout(waitForSprint, 100);
    } else {
        window.__inlineSprintFlow = null;
    }

    return true;
}

function getCategoryColorHex(categoryId) {
    var defaultColor = '#bdc3c7';
    var categories = window.projectCategories || [];
    var id = parseInt(categoryId, 10);
    if (!id) {
        return defaultColor;
    }
    for (var i = 0; i < categories.length; i++) {
        var entry = categories[i] || {};
        var key = typeof entry.key !== 'undefined' ? entry.key : entry.id;
        if (parseInt(key, 10) === id) {
            if (entry.color && entry.color.trim() !== '') {
                return entry.color;
            }
            break;
        }
    }
    return defaultColor;
}

// ===== KB_Task_Types: Sprint detection helper =====
function isSprintTask(task) {
    if (!task) {
        return false;
    }
    return task.task_type === 'sprint' || task.type === 'project';
}

function hasMilestoneFlag(value) {
    return value === true || value === 1 || value === '1' || value === 'true';
}

function hasReadonlyFlag(value) {
    return value === true || value === 1 || value === '1' || value === 'true';
}

function isMilestoneTask(task) {
    if (!task) {
        return false;
    }
    // task_type is the source of truth; ignore stale milestone flags on regular/sprint tasks.
    if (task.task_type === 'task' || task.task_type === 'sprint') {
        return false;
    }
    return task.task_type === 'milestone' || task.type === 'milestone' || hasMilestoneFlag(task.is_milestone);
}

function getMilestoneThemeColor() {
    return document.body.classList.contains('gantt-dark-mode') ? '#ffffff' : '#27ae60';
}

function normalizeMilestoneTask(task) {
    if (!task || !isMilestoneTask(task)) {
        return;
    }
    task.task_type = 'milestone';
    task.type = 'milestone';
    task.is_milestone = true;
    task.color = getMilestoneThemeColor();
    if (task.start_date) {
        task.end_date = new Date(task.start_date);
    }
    task.duration = 0;
}

function syncMilestoneMarkerSize() {
    if (typeof gantt === 'undefined' || !gantt || !gantt.config) {
        return;
    }
    var container = document.getElementById('dhtmlx-gantt-chart');
    if (!container) {
        return;
    }
    var rowHeight = parseInt(gantt.config.row_height, 10);
    if (!rowHeight || rowHeight < 1) {
        rowHeight = 35;
    }
    container.style.setProperty('--dhx-milestone-row-height', rowHeight + 'px');
}

function updateSprintListFromTasks(tasks) {
    var sprintMap = {};
    if (Array.isArray(tasks)) {
        tasks.forEach(function(task) {
            if (!task) return;
            if (isSprintTask(task)) {
                sprintMap[task.id] = task.text || ('Sprint #' + task.id);
            }
        });
    }
    window.projectSprints = Object.keys(sprintMap).map(function(id) {
        return {
            key: parseInt(id, 10),
            label: sprintMap[id]
        };
    });
    refreshSprintSectionOptions();
}

function getSprintOptionsForSelect() {
    var i18n = getGanttI18n();
    var options = [{
        key: 0,
        label: i18n.no_sprint || ''
    }];
    (window.projectSprints || []).forEach(function(item) {
        options.push({
            key: item.key,
            label: item.label
        });
    });
    return options;
}

function refreshSprintSectionOptions() {
    if (!gantt || !gantt.config || !gantt.config.lightbox || !gantt.config.lightbox.sections) {
        return;
    }
    var sprintOptions = getSprintOptionsForSelect();
    gantt.config.lightbox.sections.forEach(function(section) {
        if (section.name === 'sprint') {
            section.options = sprintOptions;
        }
    });
}

function resolveSprintSelectionForTask(task) {
    if (!task) return 0;
    
    
    // Check for pending sprint assignment from inline sprint creation
    var pendingAssignment = window.__pendingSprintIdForTask;
    if (pendingAssignment && pendingAssignment.sprintId) {
        // Compare as strings to handle type mismatches (temp IDs are numbers, server IDs might be strings)
        var pendingTaskId = String(pendingAssignment.taskId);
        var currentTaskId = String(task.id);
        
        if (pendingTaskId === currentTaskId) {
            // Apply to task and clear pending
            task.sprint_id = pendingAssignment.sprintId;
            task.parent = pendingAssignment.sprintId;
            window.__pendingSprintIdForTask = null;
            return pendingAssignment.sprintId;
        }
    }
    
    if (task.sprint_id) {
        return parseInt(task.sprint_id, 10) || 0;
    }
    if (task.parent && typeof gantt !== 'undefined' && gantt.isTaskExists(task.parent)) {
        var parentTask = gantt.getTask(task.parent);
        if (isSprintTask(parentTask)) {
            return parentTask.id;
        }
    }
    return 0;
}

function buildSprintCreationUrl() {
    try {
        var url = new URL(window.location.href);
        url.searchParams.set('create_sprint', '1');
        return url.toString();
    } catch (err) {
        var href = window.location.href || '';
        var glue = href.indexOf('?') === -1 ? '?' : '&';
        return href + glue + 'create_sprint=1';
    }
}

// Global workload map for quick lookup
window.workloadStatusMap = {};
window.workloadLegendFilter = 'all';
window.workloadMetricMode = 'count';
window.ganttTaskSearchTerm = '';
window.ganttTaskSearchVisibilityMap = null;
window.ganttTaskSearchCacheCount = -1;

var GANTT_GRID_WIDTH_STORAGE_KEY = 'ganttGridWidth';
var GANTT_WORKLOAD_PANEL_HEIGHT_STORAGE_KEY = 'ganttWorkloadPanelHeight';
var GANTT_WORKLOAD_PANEL_DEFAULT_HEIGHT = 320;
var GANTT_WORKLOAD_PANEL_MIN_HEIGHT = 180;
var GANTT_WORKLOAD_PANEL_MAX_HEIGHT = 700;

function loadSavedGridWidth() {
    try {
        var raw = localStorage.getItem(GANTT_GRID_WIDTH_STORAGE_KEY);
        var parsed = parseInt(raw, 10);
        if (isFinite(parsed) && parsed >= 220 && parsed <= 900) {
            return parsed;
        }
    } catch (err) {
        // ignore localStorage read errors
    }
    return 400;
}

function loadSavedWorkloadPanelHeight() {
    try {
        var raw = localStorage.getItem(GANTT_WORKLOAD_PANEL_HEIGHT_STORAGE_KEY);
        var parsed = parseInt(raw, 10);
        if (isFinite(parsed) && parsed >= GANTT_WORKLOAD_PANEL_MIN_HEIGHT && parsed <= GANTT_WORKLOAD_PANEL_MAX_HEIGHT) {
            return parsed;
        }
    } catch (err) {
        // ignore localStorage read errors
    }
    return GANTT_WORKLOAD_PANEL_DEFAULT_HEIGHT;
}

// Fetch project members (users and groups) for assignment dropdowns
function fetchProjectMembers(url) {
    if (!url) {
        return;
    }
    
    fetch(url, {
        method: 'GET',
        headers: {
            'Content-Type': 'application/json'
        }
    })
    .then(function(response) {
        return response.text(); // Get text first to debug
    })
    .then(function(text) {
        var data = null;
        try {
            data = JSON.parse(text);
        } catch (err) {
            console.error('Failed to parse project members JSON:', err);
            return;
        }
        if (data.result === 'ok') {
            window.projectUsers = Array.isArray(data.users) ? data.users : [];
            window.projectCategories = Array.isArray(data.groups) ? data.groups : [];  // Backend returns categories in 'groups' key
            
            // Build group member map for cascading dropdowns (keep for backward compatibility)
            window.groupMemberMap = {};
            if (Array.isArray(data.groups)) {
                data.groups.forEach(function(group) {
                    window.groupMemberMap[group.key] = group.members || [];
                });
            }
            
            // Update lightbox sections with the fetched data
            updateLightboxAssignmentOptions();
        } else {
            console.error('Failed to load project members:', data);
        }
    })
    .catch(function(error) {
        console.error('Error fetching project members:', error);
    });
}

// Update lightbox dropdown options with fetched users and groups
function updateLightboxAssignmentOptions() {
    if (!gantt || !gantt.config || !gantt.config.lightbox || !gantt.config.lightbox.sections) {
        return;
    }
    var sections = gantt.config.lightbox.sections;
    
    for (var i = 0; i < sections.length; i++) {
        if (sections[i].name === 'category') {
            sections[i].options = window.projectCategories;
        } else if (sections[i].name === 'assignee') {
            sections[i].options = window.projectUsers;
        } else if (sections[i].name === 'sprint') {
            sections[i].options = getSprintOptionsForSelect();
        }
    }
    
}

function applyLegendCategoryColors() {
    var swatches = document.querySelectorAll('.dhtmlx-legend-color[data-color]');
    for (var i = 0; i < swatches.length; i++) {
        var swatch = swatches[i];
        var color = swatch.getAttribute('data-color');
        if (color) {
            swatch.style.backgroundColor = color;
        }
    }
}

function normalizeWorkloadLegendFilter(value) {
    if (value === 'workload-available' || value === 'workload-busy' || value === 'workload-overloaded') {
        return value;
    }
    return 'all';
}

function applyWorkloadLegendFilterState() {
    var activeFilter = normalizeWorkloadLegendFilter(window.workloadLegendFilter);
    var filterItems = document.querySelectorAll('.workload-threshold-item[data-workload-filter]');

    filterItems.forEach(function(item) {
        var itemFilter = normalizeWorkloadLegendFilter(item.getAttribute('data-workload-filter'));
        var isActive = activeFilter !== 'all' && itemFilter === activeFilter;
        item.classList.toggle('is-active', isActive);
        item.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    });
}

function setWorkloadLegendFilter(nextFilter) {
    var normalizedNext = normalizeWorkloadLegendFilter(nextFilter);
    var current = normalizeWorkloadLegendFilter(window.workloadLegendFilter);

    // Clicking the active filter again clears it.
    window.workloadLegendFilter = current === normalizedNext ? 'all' : normalizedNext;
    applyWorkloadLegendFilterState();

    if (typeof gantt !== 'undefined' && gantt && typeof gantt.getTaskByTime === 'function') {
        updateWorkloadPanel(gantt.getTaskByTime(), []);
    }
}

function setupWorkloadLegendFilters() {
    var filterItems = document.querySelectorAll('.workload-threshold-item[data-workload-filter]');
    if (!filterItems.length) {
        return;
    }

    filterItems.forEach(function(item) {
        if (item.dataset.workloadFilterBound === '1') {
            return;
        }
        item.dataset.workloadFilterBound = '1';
        item.addEventListener('click', function() {
            setWorkloadLegendFilter(item.getAttribute('data-workload-filter'));
        });
    });

    applyWorkloadLegendFilterState();
}

function normalizeTaskSearchTerm(value) {
    return (value || '').toString().trim().toLowerCase();
}

function buildTaskSearchVisibilityMap(searchTerm) {
    var normalizedTerm = normalizeTaskSearchTerm(searchTerm);
    if (!normalizedTerm || typeof gantt === 'undefined' || !gantt || typeof gantt.eachTask !== 'function') {
        return null;
    }

    var parentById = {};
    var directMatchIds = [];

    gantt.eachTask(function(task) {
        if (!task || task.id === undefined || task.id === null) {
            return;
        }

        var taskId = String(task.id);
        var parentId = (task.parent !== undefined && task.parent !== null) ? String(task.parent) : '0';
        var taskText = (task.text || '').toString().toLowerCase();

        parentById[taskId] = parentId;
        if (taskText.indexOf(normalizedTerm) !== -1) {
            directMatchIds.push(taskId);
        }
    });

    var visibleMap = {};
    directMatchIds.forEach(function(matchedTaskId) {
        var cursor = matchedTaskId;
        var hopGuard = 0;

        while (cursor && cursor !== '0' && hopGuard < 5000) {
            if (visibleMap[cursor]) {
                break;
            }
            visibleMap[cursor] = true;
            cursor = parentById[cursor];
            hopGuard++;
        }
    });

    return visibleMap;
}

function refreshTaskSearchVisibilityMap() {
    window.ganttTaskSearchVisibilityMap = buildTaskSearchVisibilityMap(window.ganttTaskSearchTerm);
    if (typeof gantt !== 'undefined' && gantt && typeof gantt.getTaskCount === 'function') {
        window.ganttTaskSearchCacheCount = gantt.getTaskCount();
    } else {
        window.ganttTaskSearchCacheCount = -1;
    }
}

function setTaskSearchTerm(nextTerm) {
    window.ganttTaskSearchTerm = normalizeTaskSearchTerm(nextTerm);
    refreshTaskSearchVisibilityMap();

    if (typeof gantt !== 'undefined' && gantt && typeof gantt.refreshData === 'function') {
        gantt.refreshData();
    }
}

function setupTaskTableSearch() {
    var searchInput = document.getElementById('dhtmlx-task-table-search');
    if (!searchInput || searchInput.dataset.searchBound === '1') {
        return;
    }

    searchInput.dataset.searchBound = '1';
    searchInput.value = window.ganttTaskSearchTerm || '';

    searchInput.addEventListener('input', function() {
        setTaskSearchTerm(searchInput.value);
    });

    searchInput.addEventListener('search', function() {
        setTaskSearchTerm(searchInput.value);
    });

    searchInput.addEventListener('keydown', function(event) {
        if (event.key === 'Escape') {
            searchInput.value = '';
            setTaskSearchTerm('');
        }
    });
}

function jumpToToday() {
    if (typeof gantt === 'undefined' || !gantt || typeof gantt.showDate !== 'function') {
        return;
    }
    var today = new Date();
    today.setHours(0, 0, 0, 0);
    gantt.showDate(today);
}

function focusTodayOnInitialLoad() {
    if (window.__ganttInitialTodayFocusDone) {
        return;
    }
    window.__ganttInitialTodayFocusDone = true;

    // Let any final post-init render finish before centering on today's date.
    setTimeout(function() {
        jumpToToday();
    }, 60);
}

function escapeTooltipHtml(value) {
    if (value === null || value === undefined) {
        return '';
    }
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

var toolbarViewportFitTimeout = null;

function extractToolbarLabelText(button) {
    if (!button) {
        return '';
    }

    var labelParts = [];
    Array.prototype.forEach.call(button.childNodes, function(node) {
        if (!node) {
            return;
        }
        if (node.nodeType === Node.TEXT_NODE) {
            labelParts.push(node.textContent || '');
            return;
        }
        if (node.nodeType === Node.ELEMENT_NODE && node.tagName !== 'I') {
            labelParts.push(node.textContent || '');
        }
    });

    var resolved = labelParts.join(' ').replace(/\s+/g, ' ').trim();
    if (!resolved) {
        resolved = (button.textContent || '').replace(/\s+/g, ' ').trim();
    }
    return resolved;
}

function getCompactToolbarLabel(fullLabel) {
    var normalized = (fullLabel || '').replace(/\s+/g, ' ').trim();
    if (!normalized) {
        return '';
    }
    var words = normalized.split(' ');
    if (words.length <= 1) {
        return normalized;
    }
    if (words[0].length <= 3 && words.length >= 2) {
        return words[0] + ' ' + words[1];
    }
    return words[0];
}

function ensureToolbarButtonMetadata(button) {
    if (!button || button.dataset.kbToolbarReady === '1') {
        return;
    }

    var icon = button.querySelector('i');
    if (!icon) {
        return;
    }

    var fullLabel = extractToolbarLabelText(button);
    button.dataset.kbToolbarReady = '1';
    button.dataset.kbIconClass = icon.className || '';
    button.dataset.kbFullLabel = fullLabel;
    button.dataset.kbCompactLabel = getCompactToolbarLabel(fullLabel);
    if (fullLabel && !button.getAttribute('aria-label')) {
        button.setAttribute('aria-label', fullLabel);
    }
}

function renderToolbarButtonLabel(button, labelMode) {
    if (!button) {
        return;
    }
    ensureToolbarButtonMetadata(button);

    var iconClass = button.dataset.kbIconClass || '';
    var fullLabel = button.dataset.kbFullLabel || '';
    var compactLabel = button.dataset.kbCompactLabel || fullLabel;
    var nextLabel = fullLabel;

    if (labelMode === 'compact') {
        nextLabel = compactLabel;
    } else if (labelMode === 'icon') {
        nextLabel = '';
    }

    button.textContent = '';
    var icon = document.createElement('i');
    icon.className = iconClass;
    button.appendChild(icon);
    if (nextLabel) {
        button.appendChild(document.createTextNode(' ' + nextLabel));
    }
}

function setResponsiveHidden(element, shouldHide) {
    if (!element) {
        return;
    }
    if (!Object.prototype.hasOwnProperty.call(element.dataset, 'kbOriginalHidden')) {
        element.dataset.kbOriginalHidden = element.hidden ? '1' : '0';
    }
    var originallyHidden = element.dataset.kbOriginalHidden === '1';
    element.hidden = originallyHidden || !!shouldHide;
}

function toolbarHasWrappedRows(toolbar) {
    if (!toolbar) {
        return false;
    }
    var firstTop = null;
    var hasWrap = false;
    Array.prototype.forEach.call(toolbar.children, function(child) {
        if (!child || child.hidden || child.offsetParent === null) {
            return;
        }
        if (firstTop === null) {
            firstTop = child.offsetTop;
            return;
        }
        if (Math.abs(child.offsetTop - firstTop) > 2) {
            hasWrap = true;
        }
    });
    return hasWrap;
}

function applyToolbarViewportMode(mode) {
    var toolbar = document.querySelector('.dhtmlx-gantt-toolbar');
    if (!toolbar) {
        return;
    }

    var addTaskBtn = document.getElementById('dhtmlx-add-task');
    var workloadBtn = document.getElementById('dhtmlx-toggle-resources');
    var settingsBtn = document.getElementById('dhtmlx-settings-btn');
    var groupLabel = toolbar.querySelector('.dhtmlx-group-label');
    var groupByWrap = toolbar.querySelector('.dhtmlx-group-by');
    var searchWrap = toolbar.querySelector('.dhtmlx-task-search--toolbar');
    var separators = toolbar.querySelectorAll('.dhtmlx-toolbar-separator');

    var labelMode = 'full';
    var hideGroupLabel = false;
    var hideSearch = false;
    var hideSeparators = false;
    var hideGroupBlock = false;

    if (mode === 1) {
        labelMode = 'compact';
        hideGroupLabel = true;
        hideSeparators = true;
    } else if (mode === 2) {
        labelMode = 'compact';
        hideGroupLabel = true;
        hideSearch = true;
        hideSeparators = true;
    } else if (mode >= 3) {
        labelMode = 'icon';
        hideGroupLabel = true;
        hideSearch = true;
        hideSeparators = true;
        hideGroupBlock = true;
    }

    renderToolbarButtonLabel(addTaskBtn, labelMode);
    renderToolbarButtonLabel(workloadBtn, labelMode);
    renderToolbarButtonLabel(settingsBtn, labelMode);

    setResponsiveHidden(groupLabel, hideGroupLabel);
    setResponsiveHidden(searchWrap, hideSearch);
    setResponsiveHidden(groupByWrap, hideGroupBlock);

    Array.prototype.forEach.call(separators, function(separator) {
        setResponsiveHidden(separator, hideSeparators);
    });
}

function fitToolbarToViewport() {
    // Keep legacy spacing/labels behavior: do not auto-compact toolbar controls.
    applyToolbarViewportMode(0);
}

function requestToolbarViewportFit(delay) {
    var wait = typeof delay === 'number' ? delay : 80;
    clearTimeout(toolbarViewportFitTimeout);
    toolbarViewportFitTimeout = setTimeout(function() {
        fitToolbarToViewport();
    }, wait);
}

function setupToolbarViewportController() {
    if (window.__toolbarViewportControllerBound) {
        requestToolbarViewportFit(0);
        return;
    }
    window.__toolbarViewportControllerBound = true;
    window.addEventListener('resize', function() {
        requestToolbarViewportFit(40);
    });
    requestToolbarViewportFit(0);
    requestToolbarViewportFit(220);
}

function setActiveViewModeButton(mode) {
    var viewButtons = document.querySelectorAll('.btn-dhtmlx-view');
    viewButtons.forEach(function(button) {
        if (button.getAttribute('data-view') === mode) {
            button.classList.add('active');
        } else {
            button.classList.remove('active');
        }
    });
}

function setupKeyboardShortcuts() {
    if (window.__keyboardShortcutsBound) {
        return;
    }
    window.__keyboardShortcutsBound = true;

    function isTypingContext(target) {
        if (!target) {
            return false;
        }
        if (target.isContentEditable) {
            return true;
        }
        var tag = (target.tagName || '').toLowerCase();
        if (tag === 'input' || tag === 'textarea' || tag === 'select') {
            return true;
        }
        return !!target.closest('.gantt_cal_light, .gantt_cal_quick_info');
    }

    function executeShortcutAction(actionKey) {
        switch (actionKey) {
            case 'a':
                gantt.createTask();
                return true;
            case 't':
                jumpToToday();
                return true;
            case 'w':
                changeViewMode('Week');
                setActiveViewModeButton('Week');
                return true;
            case 'd':
                changeViewMode('Day');
                setActiveViewModeButton('Day');
                return true;
            case 'm':
                changeViewMode('Month');
                setActiveViewModeButton('Month');
                return true;
            case 'r':
                var workloadBtn = document.getElementById('dhtmlx-toggle-resources');
                if (workloadBtn) {
                    workloadBtn.click();
                    return true;
                }
                return false;
        }
        return false;
    }

    document.addEventListener('keydown', function(event) {
        if (event.altKey || event.ctrlKey || event.metaKey) {
            return;
        }
        if (isTypingContext(event.target)) {
            return;
        }
        if (!event.shiftKey) {
            return;
        }
        if (!event.key || event.key.length !== 1) {
            return;
        }

        var key = event.key.toLowerCase();
        if (executeShortcutAction(key)) {
            event.preventDefault();
            event.stopPropagation();
        }
    });
}

function setupResizablePanels() {
    return;
}

document.addEventListener('DOMContentLoaded', function() {
    
    // Get the container element
    var container = document.getElementById('dhtmlx-gantt-chart');
    if (!container) {
        document.body.classList.remove('dhtmlx-gantt-page-active');
        document.documentElement.classList.remove('dhtmlx-gantt-page-active');
        // Not on Gantt page - this is expected, skip initialization
        console.debug('Gantt container not found - skipping initialization (not on Gantt page)');
        return;
    }
    document.body.classList.add('dhtmlx-gantt-page-active');
    document.documentElement.classList.add('dhtmlx-gantt-page-active');
    applyLegendCategoryColors();
    window.workloadMetricMode = normalizeWorkloadMetricMode(localStorage.getItem('ganttWorkloadMetricMode'));
    updateWorkloadLegendThresholdLabels();
    setupWorkloadLegendFilters();
    setupTaskTableSearch();
    setupToolbarViewportController();
    // --- Group-by dropdown: navigate with &group_by=<value> (CSP-safe) ---
    if (!window.__groupByBound) {
        window.__groupByBound = true;
        var sel = document.getElementById('group-by-select');
        if (sel) {
          var base = sel.getAttribute('data-nav-base') || '';
          sel.addEventListener('change', function () {
            try {
              var url = new URL(base, window.location.origin);
              url.searchParams.set('group_by', sel.value);
              window.location.assign(url.toString());
            } catch (e) {
              var glue = base.indexOf('?') === -1 ? '?' : '&';
              window.location.assign(base + glue + 'group_by=' + encodeURIComponent(sel.value));
            }
          });
        }
      }
    
    
    // Initialize DHtmlX Gantt
    var initialized = initDhtmlxGantt();
    
    if (!initialized) {
        console.error('Failed to initialize DHtmlX Gantt');
        return;
    }

    setupKeyboardShortcuts();
    setupResizablePanels();
    
    // Load task data from data attribute
    var taskDataString = container.getAttribute('data-tasks');
    var taskData = null;
    
    // try {
    //     if (taskDataString) {
    //         taskData = JSON.parse(taskDataString);
    //     }
    // } catch (e) {
    //     console.error('Failed to parse task data:', e);
    // }
    
    // if (taskData && taskData.data && taskData.data.length > 0) {
    //     loadGanttData(taskData);
    // } else {
    //     console.warn('No task data found, loading empty chart');
    //     loadGanttData({data: [], links: []});
    // }

    // Load task data from the data-tasks attribute.

    
    try {
        if (taskDataString) {
            taskData = JSON.parse(taskDataString);
        } else {
            console.warn('No data-tasks attribute found');
        }
    } catch (e) {
        console.error('Failed to parse task data:', e);
    }
    
    if (taskData && taskData.data && taskData.data.length > 0) {
        loadGanttData(taskData);
    } else {
        console.warn('No task data found, loading empty chart');
        loadGanttData({data: [], links: []});
    }
    applyInitialGrouping();
    handleCreateSprintShortcut();

    
    // Setup URLs from data attributes
    window.ganttUrls = {
        update: container.getAttribute('data-update-url'),
        create: container.getAttribute('data-create-url'),
        remove: container.getAttribute('data-remove-url'),
        createLink: container.getAttribute('data-create-link-url'),
        removeLink: container.getAttribute('data-remove-link-url'),
        getData: container.getAttribute('data-get-data-url')  // ✅ NEW: Fast JSON refresh endpoint
    };
    
    // Fetch project members (users and groups) for assignment dropdowns
    var projectMembersUrl = container.getAttribute('data-project-members-url');
    if (projectMembersUrl) {
        fetchProjectMembers(projectMembersUrl);
    }
    
    // Setup event handlers
    setupGanttEventHandlers();
});


// ===== KB_Init_Core: Base gantt config, templates, and lightbox layout =====
function initDhtmlxGantt() {
    // Check if DHtmlX Gantt library is loaded
    if (typeof gantt === 'undefined') {
        console.error('DHtmlX Gantt library not loaded!');
        return false;
    }
    
    // Check if the container element exists
    var container = document.getElementById('dhtmlx-gantt-chart');
    if (!container) {
        console.error('Gantt container element not found! Looking for #dhtmlx-gantt-chart');
        return false;
    }
    
    
    // Configure DHtmlX Gantt with NEW scale configuration format
    gantt.config.date_format = "%Y-%m-%d %H:%i";
    gantt.config.xml_date = "%Y-%m-%d %H:%i";
    
    // NEW scale configuration format (fixes deprecation warnings)
    // ✅ Apply saved zoom level from localStorage (if available)
    if (currentZoomLevel >= 0 && zoomLevels[currentZoomLevel]) {
        gantt.config.scales = zoomLevels[currentZoomLevel].scales;
    } else {
        // Default to day view (level 1)
    gantt.config.scales = [
        {unit: "week", step: 1, format: "Week #%W"},
        {unit: "day", step: 1, format: "%d %M"}
    ];
    }
    
    // Ensure grid is visible.
    gantt.config.grid_width = loadSavedGridWidth();
    gantt.config.grid_resize = false;
    gantt.config.keep_grid_width = true;
    gantt.config.show_grid = true;
    gantt.config.initial_scroll = false;
    gantt.config.drag_resize = true;
    gantt.config.drag_move = true;
    gantt.config.drag_project = true;
    gantt.config.readonly = false;
    // Hard override: ignore backend readonly field for drag/edit gating.
    gantt.config.readonly_property = "__kb_force_not_readonly__";
    
    // Enable plugins
    gantt.plugins({
        tooltip: true,
        keyboard_navigation: true,
        grouping: true
        // NOTE: auto_scheduling is a PRO feature, not available in GPL
    });
    
    // Enable drag for links
    gantt.config.drag_links = true;
    gantt.config.show_links = true;
    // Remove corner nodes so link segments meet directly.
    gantt.config.link_radius = 0;
    
    // Configure link types
    gantt.config.types = {
        task: "task",
        project: "project",
        milestone: "milestone"
    };

    // Allow drag-to-reorder rows in the grid panel.
    gantt.config.order_branch = true;
    gantt.config.order_branch_free = true;

    // Enable grid sorting and custom sorters.
    gantt.config.sort = true;
    gantt.sorters = gantt.sorters || {};
    gantt.sorters.start_date = function(a, b) {
        var aDate = parseDateValue(a.start_date);
        var bDate = parseDateValue(b.start_date);
        var aTime = aDate ? aDate.getTime() : 0;
        var bTime = bDate ? bDate.getTime() : 0;
        return aTime - bTime;
    };
    gantt.sorters.priority = function(a, b) {
        var priorityOrder = { low: 1, medium: 2, high: 3 };
        var aPriority = String(a.priority || '').toLowerCase();
        var bPriority = String(b.priority || '').toLowerCase();
        var aValue = priorityOrder.hasOwnProperty(aPriority) ? priorityOrder[aPriority] : 99;
        var bValue = priorityOrder.hasOwnProperty(bPriority) ? priorityOrder[bPriority] : 99;
        return aValue - bValue;
    };
    
    // Configure columns.
    gantt.config.columns = [
        {name: "text", label: "Task Name", tree: true, width: 200},
        {name: "start_date", label: "Start Date", align: "center", width: 100, sort: "start_date"},
        {name: "duration", label: "Duration", align: "center", width: 60},
        {name: "priority", label: "Priority", align: "center", width: 80, sort: "priority"},
        {name: "add", label: "", width: 44}
    ];
    
    // ===== KB_Task_Dependencies: Link classes for milestone endpoint tuning =====
    gantt.templates.link_class = function(link) {
        if (!link || !gantt.isTaskExists(link.target)) {
            return "";
        }

        var targetTask = gantt.getTask(link.target);
        if (isMilestoneTask(targetTask)) {
            return "kb-link-target-milestone";
        }

        return "";
    };

    //new
    gantt.templates.task_class = function(start, end, task) {
        var className = "";
        var isMilestone = isMilestoneTask(task);
        if (isMilestone) {
            normalizeMilestoneTask(task);
            className += "dhtmlx-milestone-marker ";
        }
        
        if (task.task_type === 'sprint' || task.type === 'project') {
            className += "sprint-block ";
        } else if (task.priority) {
            className += "dhtmlx-priority-" + task.priority + " ";
        }
        
        if (hasReadonlyFlag(task.readonly) && isMilestoneTask(task)) {
            className += "dhtmlx-readonly ";
        }
        
        // Add workload-based border class
        if (!isMilestone) {
            var workloadClass = getWorkloadClassForTask(task);
            if (workloadClass) {
                className += workloadClass + " ";
            }
        }
        
        return className;
    };
    
    // Progress template (disabled)
    gantt.templates.progress_text = function(start, end, task) {
        return "";
    };
    
    // Task text template - keep native milestone diamond without bar text
    gantt.templates.task_text = function(start, end, task) {
        if (isMilestoneTask(task)) {
            return "";
        }

        return task.text;
    };
    
    // ===== KB_Name_Display: Assignee name on right side of task bar =====
    gantt.templates.rightside_text = function(start, end, task) {
        if (isMilestoneTask(task)) {
            return "";
        }
        if (task.assignee) {
            return task.assignee;
        }
        return "";
    };
    
    // Update tooltip to show category and assignee information
    // (originally lived in Assets/gantt.js as a separate extension)
    gantt.templates.tooltip_text = function(start, end, task) {
        var i18n = getGanttI18n();
        var assigneeLabel = escapeTooltipHtml(task.assignee || i18n.unassigned || '');
        var categoryLabel = escapeTooltipHtml(task.group || 'No Category');  // task.group contains category name
        var taskText = escapeTooltipHtml(task.text || '');
        var startLabel = escapeTooltipHtml(gantt.templates.tooltip_date_format(start));
        var endLabel = escapeTooltipHtml(gantt.templates.tooltip_date_format(end));
        var safeLink = task.link ? escapeTooltipHtml(task.link) : '';
        var html = "";

        if (isMilestoneTask(task)) {
            html += "<div class='kb-tooltip-row'><b>Milestone:</b> " + taskText + "</div>";
            html += "<div class='kb-tooltip-row'><b>Date:</b> " + startLabel + "</div>";
            html += "<div class='kb-tooltip-row'><b>Assigned to:</b> " + assigneeLabel + "</div>";

            if (task.link) {
                html += "<div class='kb-tooltip-link'><a href='" + safeLink + "' target='_blank' rel='noopener noreferrer'>View in Kanboard</a></div>";
            }
            return html;
        }
        
        html += "<div class='kb-tooltip-row'><b>Task:</b> " + taskText + "</div>";
        html += "<div class='kb-tooltip-row'><b>Category:</b> <span class='kb-tooltip-strong'>" + categoryLabel + "</span></div>";
        html += "<div class='kb-tooltip-row'><b>Assigned to:</b> " + assigneeLabel + "</div>";
        html += "<div class='kb-tooltip-row'><b>Start:</b> " + startLabel + "</div>";
        html += "<div class='kb-tooltip-row'><b>End:</b> " + endLabel + "</div>";
        
        // Preserve the \"View in Kanboard\" link behavior from Assets/gantt.js
        if (task.link) {
            html += "<div class='kb-tooltip-link'><a href='" + safeLink + "' target='_blank' rel='noopener noreferrer'>View in Kanboard</a></div>";
        }
        
        return html;
    };
    
    // ===== KB_Interactive_Schedule: Generic DHTMLX extensions (context menu, shortcuts) =====
    
    // Enhanced context menu: add \"View in Kanboard\" item when a task has a link
    if (gantt.ext && gantt.ext.contextmenu) {
        gantt.ext.contextmenu.attachEvent("onBeforeShow", function(id, point) {
            var task = gantt.getTask(id);
            var items = gantt.ext.contextmenu.getItems();
            
            if (task && task.link) {
                items.push({
                    text: "View in Kanboard",
                    id: "view_kanboard",
                    href: task.link,
                    target: "_blank"
                });
            }
            
            return true;
        });
    }
    
    // Keyboard shortcuts are handled via setupKeyboardShortcuts() using
    // low-conflict Shift + key actions.

    // new code for lightbox + link to kb
    // Configure lightbox sections to add "View in Kanboard" button
gantt.config.lightbox.sections = [
    {name: "type", height: 22, map_to: "task_type", type: "select", options: [
        {key: "task", label: "Task"},
        {key: "milestone", label: "Milestone"},
        {key: "sprint", label: "Sprint"}
    ]},
    {name: "description", height: 22, map_to: "text", type: "textarea", focus: true},
    {name: "tasks", height: 22, map_to: "child_tasks", type: "template", focus: true},
    {name: "category", height: 22, map_to: "category_id", type: "select", options: []},
    {name: "assignee", height: 22, map_to: "owner_id", type: "select", options: []},
    {name: "sprint", height: 22, map_to: "sprint_id", type: "select", options: []},
    {name: "priority", height: 22, map_to: "priority", type: "select", options: [
        {key: "low", label: "Low"},
        {key: "medium", label: "Medium"},
        {key: "high", label: "High"}
    ]},
    {name: "time", type: "duration", map_to: "auto"},
    {name: "kanboard_link", height: 40, type: "template", map_to: "my_template"}
];

// Custom labels for lightbox sections
gantt.locale.labels.section_type = "Type";
gantt.locale.labels.section_tasks = "Tasks (Sprint Only)";
gantt.locale.labels.section_category = "Category";
gantt.locale.labels.section_assignee = "Assign To";
gantt.locale.labels.section_sprint = "Sprint";
gantt.locale.labels.section_kanboard_link = "Quick Actions";

// Set default values for new tasks
gantt.attachEvent("onBeforeLightbox", function(id) {
    var task = gantt.getTask(id);
    
    // Check if this is a new task (temporary ID) or existing task
    var isNewTask = (typeof id === 'string' && id.toString().indexOf('$') === 0) || 
                    (typeof id === 'number' && id < 0) ||
                    (typeof id === 'string' && id.toString().indexOf('new_') === 0); // DHtmlX uses temp IDs for unsaved tasks
    
    
    // Normalize legacy "normal" priority to "medium".
    if (!task.priority || task.priority === "normal") {
        task.priority = "medium";
    }
    
    // Set default owner_id to 0 (unassigned) if not set
    if (task.owner_id === undefined || task.owner_id === null) {
        task.owner_id = 0;
    }
    
    // Ensure assignee label is populated
    var i18n = getGanttI18n();
    if (!task.assignee || task.assignee === '' || task.assignee === (i18n.unassigned || '')) {
        task.assignee = getUserLabelById(task.owner_id);
    }
    
    // Set default category_id to 0 if not set
    if (task.category_id === undefined || task.category_id === null) {
        task.category_id = 0;
    }
    
    // Set task_type based on existing properties
    if (!task.task_type) {
        if (isMilestoneTask(task)) {
            task.task_type = 'milestone';
        } else if (task.type === 'project') {
            task.task_type = 'sprint';
        } else {
            task.task_type = 'task';
        }
    }
    
    // Set child_tasks array if not exists
    if (!task.child_tasks) {
        task.child_tasks = [];
    }
    
    // Store isNewTask flag for later use
    task._isNewTask = isNewTask;
    
    // Add class to lightbox to control Type field visibility via CSS (no flash!)
    setTimeout(function() {
        var lightbox = document.querySelector('.gantt_cal_light');
        if (lightbox) {
            if (isNewTask) {
                lightbox.classList.add('gantt-new-task');
            } else {
                lightbox.classList.remove('gantt-new-task');
            }
        }
    }, 0); // Use 0 delay for immediate execution
    
    
    return true;
});

// Note: onAfterLightbox removed - setting the value in setupLightboxFieldToggle instead
// This avoids conflicts with the main initialization logic

// Watch for lightbox to appear and handle milestone field hiding + cascading dropdowns
var lightboxObserver = new MutationObserver(function(mutations) {
    mutations.forEach(function(mutation) {
        mutation.addedNodes.forEach(function(node) {
            if (node.nodeType === 1 && node.classList && node.classList.contains('gantt_cal_light')) {

                // Immediately set milestone/sprint classes before delayed setup to avoid flash
                try {
                    var state = gantt.getState ? gantt.getState() : null;
                    var selectedId = (state && state.lightbox) ? state.lightbox : gantt.getSelectedId();
                    if (selectedId && gantt.isTaskExists(selectedId)) {
                        var selectedTask = gantt.getTask(selectedId);
                        if (selectedTask) {
                            if (hasMilestoneFlag(selectedTask.is_milestone) || selectedTask.task_type === 'milestone') {
                                node.classList.add('gantt-milestone-type');
                            } else {
                                node.classList.remove('gantt-milestone-type');
                            }
                            if (selectedTask.task_type === 'sprint' || selectedTask.type === 'project') {
                                node.classList.add('gantt-show-sprint-tasks');
                            } else {
                                node.classList.remove('gantt-show-sprint-tasks');
                            }
                        }
                    }
                } catch (err) {
                    console.warn('Failed to set initial lightbox classes', err);
                }
                
                // Run immediately to avoid flash, then fallback after short delay for lazy elements
                setupLightboxFieldToggle();
                setupCascadingAssignmentDropdowns();
                setupSprintSelector();
                setupDateValidation();
                setTimeout(function() {
                    setupLightboxFieldToggle();
                    setupCascadingAssignmentDropdowns();
                    setupSprintSelector();
                    setupDateValidation();
                }, 100);
            }
        });
    });
});

// Start observing the document for lightbox
lightboxObserver.observe(document.body, {
    childList: true,
    subtree: true
});

function setupLightboxFieldToggle(retryCount) {
    retryCount = retryCount || 0;
    
    var lightbox = document.querySelector('.gantt_cal_light');
    
    if (!lightbox && retryCount < 10) {
        setTimeout(function() {
            setupLightboxFieldToggle(retryCount + 1);
        }, 50);
        return;
    }
    
    if (!lightbox) {
        return;
    }
    
    
    var taskId = gantt.getSelectedId();
    var task = taskId ? gantt.getTask(taskId) : null;
    
    var typeSelect = lightbox.querySelector('select[title="type"]');
    
    if (!typeSelect) {
        if (retryCount < 10) {
            setTimeout(function() {
                setupLightboxFieldToggle(retryCount + 1);
            }, 50);
        }
        return;
    }
    
    
    // Check if we need to force 'task' type (returning from inline sprint creation)
    var forceTaskType = window.__forceTaskTypeOnNextLightbox === true;
    if (forceTaskType) {
        window.__forceTaskTypeOnNextLightbox = false;
        
        // Also update the task object to be consistent
        if (task) {
            task.task_type = 'task';
            task.type = 'task';
            task.is_milestone = false;
        }
    }
    
    // Determine the desired type value to show in the dropdown
    var desiredType = 'task';
    if (forceTaskType) {
        desiredType = 'task';
    } else if (task) {
        if (task.task_type) {
            desiredType = task.task_type;
        } else if (hasMilestoneFlag(task.is_milestone)) {
            desiredType = 'milestone';
        } else if (task.type === 'project') {
            desiredType = 'sprint';
        }
    }
    
    // Remove any existing listeners by cloning
    var newTypeSelect = typeSelect.cloneNode(true);
    
    // Ensure the select reflects the current type (task/milestone/sprint)
    newTypeSelect.value = desiredType;
    if (newTypeSelect.value !== desiredType) {
        // fallback if option not rendered yet
        console.warn('Type option not found, defaulting to "task"');
        newTypeSelect.value = 'task';
    }
    
    typeSelect.parentNode.replaceChild(newTypeSelect, typeSelect);
    typeSelect = newTypeSelect;
    
    // Function to toggle fields based on type
    var toggleFields = function() {
        var currentValue = typeSelect.value || desiredType;
        var isMilestone = currentValue === 'milestone' || (task && isMilestoneTask(task));
        var isSprint = currentValue === 'sprint' || (task && (task.task_type === 'sprint' || task.type === 'project'));
        var isRegularTask = !isMilestone && !isSprint;
        
        
        // Scope to the lightbox markup
        var lightbox = document.querySelector('.gantt_cal_light');
        if (!lightbox) return;
        lightbox.classList.toggle('gantt-show-sprint-picker', isRegularTask);

        // Toggle sprint tasks visibility class (prevents flashing)
        if (isSprint) {
            lightbox.classList.add('gantt-show-sprint-tasks');
        } else {
            lightbox.classList.remove('gantt-show-sprint-tasks');
        }
        
        // Toggle milestone class to hide duration via CSS
        if (isMilestone) {
            lightbox.classList.add('gantt-milestone-type');
        } else {
            lightbox.classList.remove('gantt-milestone-type');
        }

        // Hide/show Priority section (select with title="priority")
        var prioritySelect = lightbox.querySelector('select[title="priority"]');
        if (prioritySelect) {
            if (!task.priority || task.priority === 'normal') {
                task.priority = 'medium';
            }
            if (!prioritySelect.value || prioritySelect.value === 'normal') {
                prioritySelect.value = task.priority;
            }
            var prContent = prioritySelect.closest('.gantt_cal_ltext') || prioritySelect.parentElement;
            var prLabel = prContent && prContent.previousElementSibling && prContent.previousElementSibling.classList && prContent.previousElementSibling.classList.contains('gantt_cal_lsection') ? prContent.previousElementSibling : null;
            if (prContent) prContent.style.display = isMilestone ? 'none' : '';
            if (prLabel) prLabel.style.display = isMilestone ? 'none' : '';
        } else {
        }
        
        // Hide/show Assign To section for sprints (sprints don't need assignees)
        var assigneeSelect = lightbox.querySelector('select[title="assignee"]');
        if (assigneeSelect) {
            var assigneeContent = assigneeSelect.closest('.gantt_cal_ltext') || assigneeSelect.parentElement;
            var assigneeLabel = assigneeContent && assigneeContent.previousElementSibling && assigneeContent.previousElementSibling.classList && assigneeContent.previousElementSibling.classList.contains('gantt_cal_lsection') ? assigneeContent.previousElementSibling : null;
            if (assigneeContent) assigneeContent.style.display = isSprint ? 'none' : '';
            if (assigneeLabel) assigneeLabel.style.display = isSprint ? 'none' : '';
            // Clear assignee for sprints
            if (isSprint) {
                assigneeSelect.value = '0';
                if (task) {
                    task.owner_id = 0;
                }
            }
        }

        // Hide/show duration section for milestones (hide entire duration bar)
        var durationCandidates = lightbox.querySelectorAll(
            '.gantt_time input[type="number"],\
             .gantt_time input[aria-label="Duration"],\
             .gantt_time input[id*="duration"],\
             .gantt_time .gantt_duration input,\
             .gantt_time .gantt_duration_value,\
             .gantt_duration_end_date'
        );
        durationCandidates.forEach(function(inp){
            if (inp && inp.style) inp.style.display = isMilestone ? 'none' : '';
            var wrap = inp.closest('.gantt_duration, .gantt_duration_line, .gantt_time_duration, .gantt_duration_end_date');
            if (wrap && wrap !== lightbox) wrap.style.display = isMilestone ? 'none' : '';
        });
        
        // Also hide the "Days" label and end date display for milestones
        var durationEndDate = lightbox.querySelector('.gantt_duration_end_date');
        if (durationEndDate) {
            durationEndDate.style.display = isMilestone ? 'none' : '';
        }

        // Toggle sprint selector visibility for regular tasks only
        var sprintSelect = lightbox.querySelector('select[title="sprint"]');
        if (sprintSelect) {
            var sprintContent = sprintSelect.closest('.gantt_cal_ltext') || sprintSelect.parentElement;
            var sprintLabel = sprintContent && sprintContent.previousElementSibling && sprintContent.previousElementSibling.classList && sprintContent.previousElementSibling.classList.contains('gantt_cal_lsection')
                ? sprintContent.previousElementSibling
                : null;
            if (sprintContent) {
                sprintContent.style.display = isRegularTask ? '' : 'none';
            }
            if (sprintLabel) {
                sprintLabel.style.display = isRegularTask ? '' : 'none';
            }
            if (!isRegularTask) {
                sprintSelect.value = '0';
                if (task) {
                    task.sprint_id = 0;
                }
            }
        }
    };
    
    // Apply on load
    toggleFields();
    
    // Apply on change
    typeSelect.addEventListener('change', function() {
        if (task) {
            var newTypeValue = typeSelect.value || 'task';
            task.task_type = newTypeValue;
            task.is_milestone = newTypeValue === 'milestone';
            if (newTypeValue === 'sprint') {
                task.type = 'project';
            } else if (newTypeValue === 'milestone') {
                task.type = 'milestone';
            } else {
                task.type = 'task';
            }
        }
        toggleFields();
    });
}

// Setup cascading dropdown logic: when group changes, filter assignee dropdown
function setupCascadingAssignmentDropdowns(retryCount) {
    retryCount = retryCount || 0;
    
    var lightbox = document.querySelector('.gantt_cal_light');
    
    if (!lightbox && retryCount < 10) {
        setTimeout(function() {
            setupCascadingAssignmentDropdowns(retryCount + 1);
        }, 50);
        return;
    }
    
    if (!lightbox) {
        return;
    }
    
    // Wait for data to be loaded
    if ((!window.projectUsers || window.projectUsers.length === 0) && retryCount < 20) {
        setTimeout(function() {
            setupCascadingAssignmentDropdowns(retryCount + 1);
        }, 100);
        return;
    }
    
    
    var taskId = gantt.getSelectedId();
    var categorySelect = lightbox.querySelector('select[title="category"]');
    var assigneeSelect = lightbox.querySelector('select[title="assignee"]');
    
    if (!categorySelect || !assigneeSelect) {
        if (retryCount < 20) {
            setTimeout(function() {
                setupCascadingAssignmentDropdowns(retryCount + 1);
            }, 50);
        }
        return;
    }
    
    
    // Manually populate the dropdowns since DHtmlX might not have done it yet
    if (categorySelect.options.length === 0 && window.projectCategories.length > 0) {
        // Add "No Category" option first
        var noCatOption = document.createElement('option');
        noCatOption.value = 0;
        noCatOption.textContent = 'No Category';
        categorySelect.appendChild(noCatOption);
        
        window.projectCategories.forEach(function(category) {
            var option = document.createElement('option');
            option.value = category.key;
            option.textContent = category.label;
            categorySelect.appendChild(option);
        });
    }
    
    if (assigneeSelect.options.length === 0 && window.projectUsers.length > 0) {
        window.projectUsers.forEach(function(user) {
            var option = document.createElement('option');
            option.value = user.key;
            option.textContent = user.label;
            assigneeSelect.appendChild(option);
        });
    }
    
    // Store the original assignee value
    var task = taskId ? gantt.getTask(taskId) : null;
    var originalAssignee = task ? (task.owner_id || 0) : 0;

    if (categorySelect) {
        categorySelect.addEventListener('change', function() {
            var selectedCategoryId = parseInt(this.value, 10) || 0;
            if (task) {
                task.category_id = selectedCategoryId;
                if (!hasMilestoneFlag(task.is_milestone) && task.task_type !== 'sprint') {
                    task.color = getCategoryColorHex(selectedCategoryId);
                    gantt.refreshTask(task.id);
                }
            }
        });
    }
    
    // Function to filter assignee dropdown based on selected category (REMOVED - categories don't have members)
    // Categories are independent of users, so no cascading logic needed
    
    /*
    // OLD CODE - kept for reference but disabled
    var filterAssignees = function() {
        var selectedGroupId = parseInt(categorySelect.value) || 0;
        
        // Get members of the selected group
        var allowedMembers = window.groupMemberMap[selectedGroupId] || [];
        
        // If "All Users" (0) is selected, show all users
        if (selectedGroupId === 0) {
            allowedMembers = window.projectUsers.map(function(u) { return u.key; });
        }
        
        
        // Clear and repopulate assignee dropdown
        assigneeSelect.innerHTML = '';
        
        window.projectUsers.forEach(function(user) {
            // Show user if they're in the allowed list or if it's the "Unassigned" option
            if (user.key === 0 || allowedMembers.indexOf(user.key) !== -1) {
                var option = document.createElement('option');
                option.value = user.key;
                option.textContent = user.label;
                assigneeSelect.appendChild(option);
            }
        });
        
        // Try to restore the original assignee if still in the list
        if (originalAssignee && allowedMembers.indexOf(originalAssignee) !== -1) {
            assigneeSelect.value = originalAssignee;
        } else {
            // Default to "Unassigned" if original assignee is not in the filtered list
            assigneeSelect.value = 0;
        }
        
    };
    
    // Set initial group based on task's assignee
    if (task && task.owner_id) {
        // Find which group contains this user
        for (var groupId in window.groupMemberMap) {
            if (window.groupMemberMap[groupId].indexOf(task.owner_id) !== -1) {
                groupSelect.value = groupId;
                break;
            }
        }
    }
    */ // End of disabled cascading logic
}

// Handle task save with sprint validation
// gantt.attachEvent("onLightboxSave", function(id, task, is_new) {
    
//     // Ensure owner_id is properly set (convert string to integer if needed)
//     if (task.owner_id !== undefined && task.owner_id !== null) {
//         task.owner_id = parseInt(task.owner_id) || 0;
//     }
    
//     // Validation: Only regular tasks must be assigned. Milestones and Sprints can be unassigned.
//     if (task.task_type === 'task' && (!task.owner_id || task.owner_id === 0)) {
//         alert('Error: Task must be assigned to a user. Please select someone from the "Assign To" dropdown.');
//         console.error('Validation failed: Task must be assigned to a user');
//         return false; // Prevent saving
//     }
    
//     // Validation: Sprints must have at least one child task
//     if (task.task_type === 'sprint' && (!task.child_tasks || task.child_tasks.length === 0)) {
//         alert('Error: Sprint must contain at least one task. Please select tasks from the "Tasks" dropdown.');
//         console.error('Validation failed: Sprint must contain at least one task');
//         return false; // Prevent saving
//     }
    
//     // Set display type and color based on task_type
//     if (task.task_type === 'sprint') {
//         task.type = "project"; // DHtmlX displays this as a parent bar
//         task.color = "#9b59b6"; // Purple color for sprints
//         task.is_milestone = false;
//     } else if (task.task_type === 'milestone') {
//         task.type = "task";
//         task.color = "#27ae60"; // Green for milestones
//         task.is_milestone = true;
//     } else {
//         task.type = "task";
//         task.is_milestone = false;
//     }
    
//     return true; // Allow saving
// });
// Handle task save with sprint validation
gantt.attachEvent("onLightboxSave", function(id, task, is_new) {
    
    // If this is an existing task (ID is a real server ID, not temporary),
    // and DHTMLX thinks it's new, we need to force it to be treated as an update
    var isRealServerId = id && typeof id === 'number' && id < 1700000000000;
    if (is_new && isRealServerId) {
        // Mark this task as needing explicit update save
        window.__forceUpdateTaskId = id;
    }
      // 🔧 FIX: force update task.task_type from UI dropdown
      var typeSection = gantt.getLightboxSection("type");
      if (typeSection && typeSection.getValue) {
          task.task_type = typeSection.getValue();
      }
      
    // --- ✨ FIX: Retrieve sprint child task selections before validation ---
    if (task.task_type === "sprint") {
        var section = gantt.getLightboxSection("tasks");
        if (section && section.getValue) {
            task.child_tasks = section.getValue(); 
        }

        // Validation: sprint must include at least one real child task.
        var sprintChildrenRaw = task.child_tasks;
        var sprintChildren = [];
        if (Array.isArray(sprintChildrenRaw)) {
            sprintChildren = sprintChildrenRaw;
        } else if (typeof sprintChildrenRaw === 'string' && sprintChildrenRaw.trim() !== '') {
            sprintChildren = sprintChildrenRaw.split(',');
        }
        sprintChildren = sprintChildren
            .map(function(childId) { return parseInt(childId, 10) || 0; })
            .filter(function(childId) { return childId > 0; });
        task.child_tasks = sprintChildren;
        if (sprintChildren.length === 0) {
            var sprintValidationMessage = 'Sprint must contain at least one task. Please select tasks from the "Tasks" section.';
            if (typeof window.singleToast === 'function') {
                window.singleToast(sprintValidationMessage);
            } else if (typeof gantt !== 'undefined' && typeof gantt.message === 'function') {
                gantt.message({ type: "warning", text: sprintValidationMessage, expire: 1500 });
            } else {
                alert('Error: ' + sprintValidationMessage);
            }
            console.error('Validation failed: Sprint must contain at least one task');
            return false;
        }
    }

    // Ensure owner_id is integer and update assignee label
    if (task.owner_id !== undefined && task.owner_id !== null) {
        task.owner_id = parseInt(task.owner_id) || 0;
        task.assignee = getUserLabelById(task.owner_id);
    }

    // Read sprint_id directly from DOM select (since we populate it manually via setupSprintSelector)
    var lightbox = document.querySelector('.gantt_cal_light');
    var sprintSelect = lightbox ? lightbox.querySelector('select[title="sprint"]') : null;
    if (sprintSelect) {
        var selectedSprintId = parseInt(sprintSelect.value, 10);
        if (!isNaN(selectedSprintId)) {
            task.sprint_id = selectedSprintId;
            
            // Also update the Gantt's internal task store to ensure persistence
            if (gantt.isTaskExists(id)) {
                var ganttTask = gantt.getTask(id);
                ganttTask.sprint_id = selectedSprintId;
            }
        }
    }
    // Ensure sprint_id is always defined
    if (task.sprint_id === undefined || task.sprint_id === null) {
        task.sprint_id = 0;
    }

    // Set display type and color
    if (task.task_type === 'sprint') {
        task.type = "project";
        task.color = "#9b59b6"; // Purple
        task.is_milestone = false;
    } else if (task.task_type === 'milestone') {
        task.type = "milestone";
        task.is_milestone = true;
        normalizeMilestoneTask(task);
    } else {
        task.type = "task";
        task.is_milestone = false;
        task.color = getCategoryColorHex(task.category_id);
    }
    
    // Check if this is an inline sprint being saved
    if (window.__inlineSprintFlow) {
    }
    
    // Use string comparison to handle type mismatches
    var isInlineSprint = window.__inlineSprintFlow && 
                         window.__inlineSprintFlow.sprintTempId && 
                         String(window.__inlineSprintFlow.sprintTempId) === String(id);
    
    if (isInlineSprint) {
        window.__inlineSprintFlow.sprintSaved = true;
        
        // Store a local reference to the flow for the async callback
        var currentFlow = window.__inlineSprintFlow;
        var sprintTempId = id;
        
        // Explicitly read all values from lightbox sections to ensure we capture user's input
        var sprintText = task.text;
        var sprintOwnerId = task.owner_id || 0;
        var sprintCategoryId = task.category_id || 0;
        var sprintPriority = task.priority || 'medium';
        var sprintChildTasks = task.child_tasks || [];
        
        // Try to get fresh values from lightbox sections
        try {
            var descSection = gantt.getLightboxSection("description");
            if (descSection && descSection.getValue) {
                sprintText = descSection.getValue() || sprintText;
            }
            var assigneeSection = gantt.getLightboxSection("assignee");
            if (assigneeSection && assigneeSection.getValue) {
                sprintOwnerId = parseInt(assigneeSection.getValue(), 10) || 0;
            }
            var categorySection = gantt.getLightboxSection("category");
            if (categorySection && categorySection.getValue) {
                sprintCategoryId = parseInt(categorySection.getValue(), 10) || 0;
            }
            var prioritySection = gantt.getLightboxSection("priority");
            if (prioritySection && prioritySection.getValue) {
                sprintPriority = prioritySection.getValue() || 'medium';
            }
            var tasksSection = gantt.getLightboxSection("tasks");
            if (tasksSection && tasksSection.getValue) {
                sprintChildTasks = tasksSection.getValue() || [];
            }
        } catch (e) {
            console.warn('Error reading lightbox sections for inline sprint:', e);
        }
        
        // Send the sprint to the server now (since we skipped it in onAfterTaskAdd)
        var formattedStartDate = gantt.date.date_to_str(gantt.config.date_format)(task.start_date);
        var formattedEndDate = gantt.date.date_to_str(gantt.config.date_format)(task.end_date);
        
        // Store data for callback
        var returnTaskId = currentFlow.returnTaskId;
        var taskSnapshot = currentFlow.taskSnapshot;
        
        fetch(window.ganttUrls.create, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                text: sprintText,
                start_date: formattedStartDate,
                end_date: formattedEndDate,
                priority: sprintPriority,
                owner_id: sprintOwnerId,
                category_id: sprintCategoryId,
                task_type: 'sprint',
                child_tasks: sprintChildTasks,
                color: '#9b59b6',
                is_milestone: 0,
                sprint_id: 0
            })
        })
        .then(function(response) { return response.json(); })
        .then(function(data) {
            if (data.result === 'ok' && data.id) {
                var newSprintId = data.id;
                
                // Snapshot tasks BEFORE changeTaskId so the temp sprint is still in the store.
                // Then do changeTaskId + clearAll + re-parse all inside gantt.silent so
                // there is only ONE render at the end — no flash of sprint at the bottom.
                (function() {
                    var allTasks = [];
                    gantt.eachTask(function(t) { allTasks.push(t); });

                    // Swap temp ID → real ID in the snapshot
                    allTasks.forEach(function(t) {
                        if (String(t.id) === String(sprintTempId)) {
                            t.id = newSprintId;
                        }
                    });

                    // Re-parent selected child tasks to the sprint
                    var childSet = {};
                    (sprintChildTasks || []).forEach(function(cid) { childSet[parseInt(cid, 10)] = true; });
                    allTasks.forEach(function(t) {
                        if (childSet[parseInt(t.id, 10)]) {
                            t.parent = newSprintId;
                            t.sprint_id = newSprintId;
                        }
                    });

                    // Sort: sprints first
                    allTasks.sort(function(a, b) {
                        var aS = (a.type === 'project' || a.task_type === 'sprint') ? 1 : 0;
                        var bS = (b.type === 'project' || b.task_type === 'sprint') ? 1 : 0;
                        return bS - aS;
                    });

                    var links = gantt.getLinks();
                    gantt.silent(function() {
                        if (gantt.isTaskExists(sprintTempId)) {
                            gantt.changeTaskId(sprintTempId, newSprintId);
                        }
                        gantt.clearAll();
                        gantt.parse({ data: allTasks, links: links });
                    });
                    gantt.render();
                })();

                // Add to project sprints list
                window.projectSprints = window.projectSprints || [];
                var hasExisting = window.projectSprints.some(function(entry) {
                    return parseInt(entry.key, 10) === parseInt(newSprintId, 10);
                });
                if (!hasExisting) {
                    window.projectSprints.push({
                        key: parseInt(newSprintId, 10),
                        label: sprintText || ('Sprint #' + newSprintId)
                    });
                    refreshSprintSectionOptions();
                }
                
                
                // Check if the original task was assigned to this sprint during creation
                var originalTaskWasAssigned = false;
                
                if (returnTaskId && sprintChildTasks && sprintChildTasks.length > 0) {
                    var returnTaskIdNum = parseInt(returnTaskId, 10);
                    sprintChildTasks.forEach(function(childId, idx) {
                    });
                    originalTaskWasAssigned = sprintChildTasks.some(function(childId) {
                        return parseInt(childId, 10) === returnTaskIdNum;
                    });
                }
                
                
                // Store the new sprint ID for the original task (only if it was assigned)
                if (originalTaskWasAssigned) {
                    window.__pendingSprintIdForTask = {
                        taskId: returnTaskId,
                        sprintId: newSprintId,
                        sprintName: sprintText
                    };
                } else {
                    // Still store as a "recently created sprint" so user can easily select it
                    window.__recentlyCreatedSprint = {
                        sprintId: newSprintId,
                        sprintName: sprintText
                    };
                }
                
                // Mark that async sprint creation is complete
                window.__inlineSprintCreationComplete = true;
                
                // If lightbox is already open for the original task, update the sprint dropdown
                var lightbox = document.querySelector('.gantt_cal_light');
                if (lightbox && returnTaskId) {
                    var sprintSelect = lightbox.querySelector('select[title="sprint"]');
                    if (sprintSelect) {
                        // Add the new sprint option if not already there
                        var hasOption = Array.prototype.some.call(sprintSelect.options, function(opt) {
                            return parseInt(opt.value, 10) === newSprintId;
                        });
                        if (!hasOption) {
                            var option = document.createElement('option');
                            option.value = newSprintId;
                            option.textContent = sprintText || ('Sprint #' + newSprintId);
                            sprintSelect.appendChild(option);
                        }
                        // Select the new sprint if original task was assigned to it
                        if (originalTaskWasAssigned) {
                            sprintSelect.value = String(newSprintId);
                            // Also update the task object
                            var currentTaskId = gantt.getSelectedId();
                            if (currentTaskId && gantt.isTaskExists(currentTaskId)) {
                                var currentTask = gantt.getTask(currentTaskId);
                                currentTask.sprint_id = newSprintId;
                                currentTask.parent = newSprintId;
                            }
                        }
                    }
                }
            }
        })
        .catch(function(error) {
            console.error('Error creating inline sprint:', error);
        });
    }
    
    return true; // Allow saving
});

gantt.form_blocks["template"] = {
    render: function(sns) {
        return "<div class='dhtmlx_cal_ltext' style='height:" + sns.height + "px;'></div>";
    },
    set_value: function(node, value, task, section) {
        var projectId = document.getElementById('dhtmlx-gantt-chart').getAttribute('data-project-id');
        
        // Handle Tasks multi-select (for Sprints)
        if (section.name === 'tasks') {
            node.innerHTML = '';
            // mark this content node so CSS can target it (hide/show without flash)
            node.classList.add('sprint-tasks-block');

            var isSprintTask = task && (task.task_type === 'sprint' || task.type === 'project');
            var lightboxEl = document.querySelector('.gantt_cal_light');
            if (lightboxEl) {
                lightboxEl.classList.toggle('gantt-show-sprint-tasks', !!isSprintTask);
            }
            
            // Get all tasks in the project
            var allTasks = gantt.getTaskByTime();
            var currentTaskId = task.id;
            //var selectedTasks = task.child_tasks || [];
            var selectedTasks = (task.child_tasks || []).map(v => parseInt(v));

            // expose selection to get_value
            node._selectedTasks = Array.isArray(selectedTasks) ? selectedTasks.slice() : [];
            
            // Create container
            var container = document.createElement('div');
            container.style.cssText = 'position: relative; width: 100%;';
            
            // Create search input as the main dropdown trigger
            var searchInput = document.createElement('input');
            searchInput.type = 'text';
            searchInput.placeholder = 'Search and select tasks...';
            // Check if dark mode is active
            var isDarkMode = document.body.classList.contains('gantt-dark-mode');
            var inputStyle = isDarkMode
                ? 'width: 100%; height: 34px; padding: 6px; border: 1px solid #3a3a3a; box-sizing: border-box; background: #1a1a1a; color: #f5f5f5;'
                : 'width: 100%; height: 34px; padding: 6px; border: 1px solid #ccc; box-sizing: border-box; background: white;';
            searchInput.style.cssText = inputStyle;
            
            // Create dropdown panel (hidden by default)
            var dropdownPanel = document.createElement('div');
            var panelStyle = isDarkMode
                ? 'display: none; position: absolute; left: 0; right: 0; width: 100%; max-height: 200px; overflow-y: auto; border: 1px solid #3a3a3a; border-top: 1px solid #3a3a3a; background: #0d0d0d; z-index: 1000; box-shadow: 0 2px 8px rgba(0,0,0,0.5);'
                : 'display: none; position: absolute; left: 0; right: 0; width: 100%; max-height: 200px; overflow-y: auto; border: 1px solid #ccc; border-top: 1px solid #ddd; background: white; z-index: 1000; box-shadow: 0 2px 8px rgba(0,0,0,0.15);';
            dropdownPanel.style.cssText = panelStyle;
            
            // Store task items for filtering
            var taskItems = [];
            var taskMap = {};
            
            if (allTasks.length === 0) {
                dropdownPanel.innerHTML = '<p style="color: #999; padding: 10px; margin: 0;">No tasks available</p>';
            } else {
                allTasks.forEach(function(t) {
                    // Don't include the current task itself or other sprints
                    if (t.id === currentTaskId || t.task_type === 'sprint') return;
                    
                    // Don't include tasks already assigned to ANOTHER sprint
                    // (but DO include tasks assigned to THIS sprint - they're already selected)
                    // Also include tasks assigned to sprints that no longer exist
                    var taskSprintId = parseInt(t.sprint_id, 10) || 0;
                    var taskParentId = parseInt(t.parent, 10) || 0;
                    var isAssignedToOtherSprint = false;
                    
                    if (taskSprintId > 0 && taskSprintId !== currentTaskId) {
                        // Task has a sprint_id that's not the current sprint
                        // But check if that sprint still exists
                        if (gantt.isTaskExists(taskSprintId)) {
                            isAssignedToOtherSprint = true;
                        } else {
                            // Sprint was deleted, this task is available
                        }
                    } else if (taskParentId > 0 && taskParentId !== currentTaskId) {
                        // Check if parent is a sprint that still exists
                        if (gantt.isTaskExists(taskParentId)) {
                            var parentTask = gantt.getTask(taskParentId);
                            if (parentTask && (parentTask.task_type === 'sprint' || parentTask.type === 'project')) {
                                isAssignedToOtherSprint = true;
                            }
                        } else {
                            // Parent sprint was deleted, this task is available
                        }
                    }
                    
                    if (isAssignedToOtherSprint) return; // Skip tasks already in another sprint
                    
                    taskMap[t.id] = t;
                    
                    var option = document.createElement('div');
                    // Use CSS classes for styling instead of inline styles
                    var borderColor = isDarkMode ? '#3a3a3a' : '#f0f0f0';
                    var textColor = isDarkMode ? '#f5f5f5' : 'inherit';
                    
                    option.className = 'sprint-task-option';
                    option.style.cssText = 'padding: 8px 12px; cursor: pointer; border-bottom: 1px solid ' + borderColor + '; color: ' + textColor + ';';
                    var i18n = getGanttI18n();
                    option.textContent = t.text + ' (' + (t.assignee || i18n.unassigned || '') + ')';
                    option.dataset.taskId = t.id;
                    var numericId = parseInt(t.id);
                    option.dataset.taskText = t.text.toLowerCase();
                    option.dataset.taskAssignee = (t.assignee || i18n.unassigned || '').toLowerCase();
                    option.dataset.taskGroup = (t.group || 'uncategorized').toLowerCase(); // ✅ Add category for search
                    
                    if (selectedTasks.includes(numericId)) {
                        option.classList.add('selected');
                    }
                    
                    option.addEventListener('click', function() {
                        var taskId = parseInt(this.dataset.taskId);
                        var idx = selectedTasks.indexOf(taskId);
                        
                        if (idx === -1) {
                            // Add to selection
                            selectedTasks.push(taskId);
                            this.classList.add('selected');
                        } else {
                            // Remove from selection
                            selectedTasks.splice(idx, 1);
                            this.classList.remove('selected');
                        }
                        
                        // sync for get_value
                        node._selectedTasks = selectedTasks.slice();
                        updateSelectedDisplay();
                    });
                    
                    option.addEventListener('mouseover', function() {
                        if (!this.classList.contains('selected')) {
                            this.classList.add('hovered');
                        }
                    });
                    
                    option.addEventListener('mouseout', function() {
                        this.classList.remove('hovered');
                    });
                    
                    dropdownPanel.appendChild(option);
                    taskItems.push(option);
                });
            }
            
            // Open dropdown when search input is focused or clicked
            searchInput.addEventListener('focus', function() {
                dropdownPanel.style.display = 'block';
            });
            
            searchInput.addEventListener('click', function(e) {
                e.stopPropagation();
                dropdownPanel.style.display = 'block';
            });
            
            // Search functionality - filters as you type
            searchInput.addEventListener('input', function() {
                dropdownPanel.style.display = 'block'; // Open when typing
                var searchTerm = this.value.toLowerCase();
                taskItems.forEach(function(item) {
                    var taskText = item.dataset.taskText || '';
                    var taskAssignee = item.dataset.taskAssignee || '';
                    var taskGroup = item.dataset.taskGroup || ''; // ✅ Add category search
                    var matches = taskText.indexOf(searchTerm) !== -1 || 
                                  taskAssignee.indexOf(searchTerm) !== -1 || 
                                  taskGroup.indexOf(searchTerm) !== -1; // ✅ Search by category
                    item.style.display = matches ? '' : 'none';
                });
            });
            
            // Close dropdown when clicking outside
            document.addEventListener('click', function(e) {
                if (!container.contains(e.target)) {
                    dropdownPanel.style.display = 'none';
                }
            });
            
            // Selected tasks display (badges)
            var selectedDisplay = document.createElement('div');
            selectedDisplay.style.cssText = 'margin-top: 8px;';
            
            function updateSelectedDisplay() {
                selectedDisplay.innerHTML = '';
                // ensure current selection is available to get_value
                node._selectedTasks = selectedTasks.slice();
                
                // Find the parent row and lightbox for height adjustment
                var parentRow = node.closest('.gantt_cal_light_wide');
                
                if (selectedTasks.length === 0) {
                    selectedDisplay.style.display = 'none';
                    // Reset to normal height
                    if (parentRow) {
                        parentRow.style.height = 'auto';
                    }
                    node.style.height = '32px';
                } else {
                    selectedDisplay.style.display = 'block';
                    // Calculate needed height for badges
                    var badgeRows = Math.ceil(selectedTasks.length / 3);
                    var neededHeight = 32 + 8 + (badgeRows * 28); // input + gap + badges
                    
                    node.style.height = neededHeight + 'px';
                    if (parentRow) {
                        parentRow.style.height = 'auto';
                    }
                    
                    selectedTasks.forEach(function(taskId) {
                        var t = taskMap[taskId];
                        if (!t) return;
                        
                        var badge = document.createElement('span');
                        // Check if dark mode is active
                        var isDarkMode = document.body.classList.contains('gantt-dark-mode');
                        var badgeStyle = isDarkMode 
                            ? 'display: inline-block; background: #1a1a1a; color: #f5f5f5; padding: 4px 8px; margin: 2px; border-radius: 3px; font-size: 12px; border: 1px solid #3a3a3a;'
                            : 'display: inline-block; background: #2196F3; color: white; padding: 4px 8px; margin: 2px; border-radius: 3px; font-size: 12px;';
                        badge.style.cssText = badgeStyle;
                        badge.textContent = t.text;
                        
                        var removeBtn = document.createElement('span');
                        removeBtn.textContent = ' ×';
                        removeBtn.style.cssText = 'margin-left: 4px; cursor: pointer; font-weight: bold;';
                        removeBtn.addEventListener('click', function(e) {
                            e.stopPropagation();
                            var idx = selectedTasks.indexOf(taskId);
                            if (idx !== -1) {
                                selectedTasks.splice(idx, 1);
                                // sync for get_value
                                node._selectedTasks = selectedTasks.slice();
                                updateSelectedDisplay();
                                // Update option styling
                                taskItems.forEach(function(item) {
                                    if (parseInt(item.dataset.taskId) === taskId) {
                                        item.style.backgroundColor = 'transparent';
                                        item.style.fontWeight = 'normal';
                                    }
                                });
                            }
                        });
                        
                        badge.appendChild(removeBtn);
                        selectedDisplay.appendChild(badge);
                    });
                }
            }
            
            container.appendChild(searchInput);
            container.appendChild(dropdownPanel);
            container.appendChild(selectedDisplay);
            
            node.appendChild(container);
            
            // Initialize selected display
            updateSelectedDisplay();
            
            return;
        }
        
        // Handle Kanboard link button
        var taskId = task.id;
        
        // Build the Kanboard task view URL
        var container = document.getElementById('dhtmlx-gantt-chart');
        var taskUrlTemplate = container ? container.getAttribute('data-task-view-url-template') : '';
        var taskUrl = taskUrlTemplate ? taskUrlTemplate.replace('__TASK_ID__', taskId) : '';
        
        // Create button element using DOM (CSP-compliant - no inline onclick)
        var button = document.createElement('button');
        button.type = 'button';
        button.className = 'gantt_btn_set gantt_view_kanboard_btn';
        button.style.cssText = 'margin: 5px; padding: 8px 16px; background: #3498db; color: white; border: none; border-radius: 4px; cursor: pointer;';
        button.innerHTML = '<i class="fa fa-external-link"></i> View Task in Kanboard';
        
        // Attach event listener programmatically (CSP-compliant)
        button.addEventListener('click', function(e) {
            e.preventDefault();
            e.stopPropagation();
            window.open(taskUrl, '_blank');
            return false;
        });
        
        // Clear node and lay it out as a flex row so buttons sit side-by-side
        node.innerHTML = '';
        node.style.display = 'flex';
        node.style.alignItems = 'center';
        node.style.flexWrap = 'nowrap';
        node.appendChild(button);

        // "Unparent Task" button — drives the sprint dropdown to clear the sprint
        // association, using the same onchange path the dropdown already owns.
        // Hidden when the task has no sprint or is itself a sprint.
        //
        // Use resolveSprintSelectionForTask — the same function setupSprintSelector
        // uses — because set_value runs before setupSprintSelector sets task.sprint_id,
        // and some tasks carry sprint_id=0 but have a sprint parent that only
        // resolveSprintSelectionForTask detects.
        var unparentBtn = document.createElement('button');
        unparentBtn.type = 'button';
        unparentBtn.style.cssText = 'margin: 5px; padding: 8px 16px; background: #f39c12; color: white; border: none; border-radius: 4px; cursor: pointer;';
        unparentBtn.textContent = 'Unparent Task';

        // Capture the live task reference here — set_value receives the actual gantt
        // task object, so closing over it is more reliable than gantt.getSelectedId()
        // which can return null when the lightbox was opened without a prior row click.
        var liveTask = task;

        unparentBtn.addEventListener('click', function(e) {
            e.preventDefault();
            e.stopPropagation();
            liveTask.sprint_id = 0;
            liveTask.parent = 0;
            var lb = document.querySelector('.gantt_cal_light');
            var sprintSel = lb ? lb.querySelector('select[title="sprint"]') : null;
            if (sprintSel) {
                sprintSel.value = '0';
            }
            return false;
        });

        // Supplemental change listener using the same direct task reference so that
        // re-selecting a sprint after unparenting always writes back sprint_id and
        // parent, even if the existing onchange handler gets a null from getSelectedId().
        var lb2 = document.querySelector('.gantt_cal_light');
        var sprintSelEl = lb2 ? lb2.querySelector('select[title="sprint"]') : null;
        if (sprintSelEl) {
            sprintSelEl.addEventListener('change', function() {
                var v = parseInt(this.value, 10) || 0;
                liveTask.sprint_id = v;
                liveTask.parent = v > 0 ? v : 0;
            });
        }

        node.appendChild(unparentBtn);
    },
    get_value: function(node, task, section) {
        // Handle Tasks multi-select value retrieval
        if (section.name === 'tasks') {
            // Read the live selection stored by set_value
            var selected = node && Array.isArray(node._selectedTasks) ? node._selectedTasks : [];
            // ensure integers
            return selected.map(function(v){ return parseInt(v, 10); }).filter(function(v){ return !isNaN(v); });
        }
        return task[section.map_to];
    },
    focus: function(node) {
        // No focus needed for button
    }
};

    // new code for lightbox + link to kb

    // Filter task visibility based on the "Count unassigned tasks" setting.
    if (!window.__ganttUnassignedDisplayFilterBound) {
        window.__ganttUnassignedDisplayFilterBound = true;
        gantt.attachEvent("onBeforeTaskDisplay", function(id, task) {
            if (!shouldDisplayTaskWithUnassignedToggle(task)) {
                return false;
            }
            return shouldDisplayTaskWithTaskSearch(id);
        });
    }

    // Initialize Gantt
    try {
        syncMilestoneMarkerSize();
        gantt.init("dhtmlx-gantt-chart");

        
        // ========== FIX ARROW HEADS WITH JAVASCRIPT ==========
        // Force all arrow elements to use CSS triangles instead of dots/icons
        function fixArrowHeads() {
            document.querySelectorAll('.gantt_link_arrow, div.gantt_link_arrow').forEach(function(arrow) {
                // Remove any text content or before pseudo element
                arrow.textContent = '';
                arrow.innerHTML = '';

                var linkNode = arrow.closest('.gantt_task_link');
                var isTargetMilestoneLink = !!(linkNode && linkNode.classList.contains('kb-link-target-milestone'));
                
                // Check if dark mode is active
                var isDarkMode = document.body.classList.contains('gantt-dark-mode');
                var arrowColor = isDarkMode ? '#4a8f43' : '#4a8f43';
                
                // Force triangle styling with !important to override CSS rules
                arrow.style.setProperty('width', '0', 'important');
                arrow.style.setProperty('height', '0', 'important');
                arrow.style.setProperty('font-size', '0', 'important');
                arrow.style.setProperty('line-height', '0', 'important');
                arrow.style.setProperty('background', 'transparent', 'important');
                arrow.style.setProperty('background-color', 'transparent', 'important');
                arrow.style.setProperty('background-image', 'none', 'important');
                arrow.style.setProperty('color', 'transparent', 'important');
                arrow.style.setProperty('outline', 'none', 'important');
                arrow.style.setProperty('box-shadow', 'none', 'important');
                arrow.style.setProperty('filter', 'none', 'important');
                arrow.style.setProperty('border-image', 'none', 'important');
                arrow.style.setProperty('transform', 'none', 'important');
                arrow.style.setProperty('margin', '0', 'important');
                arrow.style.setProperty('border-style', 'solid', 'important');
                arrow.style.setProperty('border-top-color', 'transparent', 'important');
                arrow.style.setProperty('border-right-color', 'transparent', 'important');
                arrow.style.setProperty('border-bottom-color', 'transparent', 'important');
                arrow.style.setProperty('border-left-color', 'transparent', 'important');
                
                // Keep regular links visually attached; pull milestone-target arrows
                // back so they stop at the diamond edge instead of the center point.
                var offset = isTargetMilestoneLink ? 8 : 1;

                // Determine arrow direction and apply correct border with !important
                if (arrow.classList.contains('gantt_link_arrow_right')) {
                    arrow.style.setProperty('border-width', '7px 0 7px 10px', 'important');
                    arrow.style.setProperty('border-left-color', arrowColor, 'important');
                    arrow.style.setProperty('transform', 'translateX(' + (isTargetMilestoneLink ? -offset : offset) + 'px)', 'important');
                } else if (arrow.classList.contains('gantt_link_arrow_left')) {
                    arrow.style.setProperty('border-width', '7px 10px 7px 0', 'important');
                    arrow.style.setProperty('border-right-color', arrowColor, 'important');
                    arrow.style.setProperty('transform', 'translateX(' + (isTargetMilestoneLink ? offset : -offset) + 'px)', 'important');
                } else if (arrow.classList.contains('gantt_link_arrow_down')) {
                    arrow.style.setProperty('border-width', '10px 7px 0 7px', 'important');
                    arrow.style.setProperty('border-top-color', arrowColor, 'important');
                    arrow.style.setProperty('transform', 'translateY(' + (isTargetMilestoneLink ? -offset : offset) + 'px)', 'important');
                } else if (arrow.classList.contains('gantt_link_arrow_up')) {
                    arrow.style.setProperty('border-width', '0 7px 10px 7px', 'important');
                    arrow.style.setProperty('border-bottom-color', arrowColor, 'important');
                    arrow.style.setProperty('transform', 'translateY(' + (isTargetMilestoneLink ? offset : -offset) + 'px)', 'important');
                } else {
                    // Default to right arrow
                    arrow.style.setProperty('border-width', '7px 0 7px 10px', 'important');
                    arrow.style.setProperty('border-left-color', arrowColor, 'important');
                    arrow.style.setProperty('transform', 'translateX(' + (isTargetMilestoneLink ? -offset : offset) + 'px)', 'important');
                }
            });
        }

        // Align link segments to whole pixels to reduce jagged 90-degree joins.
        function snapLinkLines() {
            document.querySelectorAll('.gantt_line_wrapper div, .gantt_link_corner').forEach(function(node) {
                ['left', 'top', 'width', 'height'].forEach(function(prop) {
                    var value = node.style[prop];
                    if (value && value.indexOf('px') !== -1) {
                        var numeric = parseFloat(value);
                        if (!isNaN(numeric)) {
                            node.style[prop] = Math.round(numeric) + 'px';
                        }
                    }
                });
                node.style.setProperty('transform', 'translateZ(0)', 'important');
            });
        }

        // Run on initial load
        setTimeout(function() {
            fixArrowHeads();
            snapLinkLines();
        }, 100);
        
        // Run after any chart updates
        gantt.attachEvent("onAfterLinkAdd", function() { fixArrowHeads(); snapLinkLines(); });
        gantt.attachEvent("onAfterLinkUpdate", function() { fixArrowHeads(); snapLinkLines(); });
        gantt.attachEvent("onAfterLinkDelete", function() { fixArrowHeads(); snapLinkLines(); });
        gantt.attachEvent("onDataRender", function() { fixArrowHeads(); snapLinkLines(); });
        gantt.attachEvent("onGanttRender", function() { fixArrowHeads(); snapLinkLines(); }); // Also run after full render
        gantt.attachEvent("onDataRender", syncMilestoneMarkerSize);
        gantt.attachEvent("onGanttRender", syncMilestoneMarkerSize);
        
        // ✅ Use MutationObserver to catch any arrow DOM changes
        var observer = new MutationObserver(function(mutations) {
            var hasArrowChanges = false;
            mutations.forEach(function(mutation) {
                if (mutation.addedNodes.length) {
                    mutation.addedNodes.forEach(function(node) {
                        if (node.nodeType === 1 && (node.classList && (node.classList.contains('gantt_link_arrow') || node.classList.contains('gantt_task_link')))) {
                            hasArrowChanges = true;
                        }
                    });
                }
            });
            if (hasArrowChanges) {
                setTimeout(function() {
                    fixArrowHeads();
                    snapLinkLines();
                }, 50);
            }
        });
        
        // Observe the gantt links area
        var linksArea = document.querySelector('.gantt_links_area');
        if (linksArea) {
            observer.observe(linksArea, { childList: true, subtree: true });
        }
        
        
        // ✅ RESPONSIVE BEHAVIOR: Handle window resize
        var resizeTimeout;
        window.addEventListener('resize', function() {
            // Debounce resize events to avoid performance issues
            clearTimeout(resizeTimeout);
            resizeTimeout = setTimeout(function() {
                // Force DHTMLX to recalculate dimensions
                gantt.setSizes();
                gantt.render();
                requestToolbarViewportFit(0);
            }, 250);
        });
        
        // Initial sizing after initialization
        setTimeout(function() {
            gantt.setSizes();
            requestToolbarViewportFit(0);
        }, 100);
        
        // ✅ SETUP TOGGLE FOR MOVE DEPENDENCIES WITH TASK
        setupMoveDependenciesToggle();

        // Progress visibility is locked OFF.
        enforceProgressAlwaysOff();
        gantt.attachEvent("onBeforeGanttRender", function() {
            enforceProgressAlwaysOff();
            return true;
        });
        
        // ✅ MANUAL DEPENDENCY MOVEMENT (GPL version doesn't have auto-scheduling)
        setupManualDependencyMovement();
        
        return true;
    } catch (error) {
        console.error('Error initializing DHtmlX Gantt:', error);
        return false;
    }
}

// Global variable to track toggle state
var moveDependenciesEnabled = false;
var progressVisibilityLocked = false;

function enforceProgressAlwaysOff() {
    try {
        localStorage.removeItem('ganttShowProgress');
        localStorage.removeItem('showProgress');
    } catch (storageErr) {
        // Ignore storage access errors
    }

    if (typeof gantt === 'undefined' || !gantt || !gantt.config) {
        return;
    }

    if (!progressVisibilityLocked) {
        var descriptor = Object.getOwnPropertyDescriptor(gantt.config, 'show_progress');
        if (!descriptor || descriptor.configurable !== false) {
            try {
                Object.defineProperty(gantt.config, 'show_progress', {
                    configurable: false,
                    enumerable: true,
                    get: function() { return false; },
                    set: function(_) {
                        // Progress visibility is intentionally locked off.
                    }
                });
            } catch (lockErr) {
                // If locking fails, fallback to forced assignment below.
            }
        }
        progressVisibilityLocked = true;
    }

    try {
        gantt.config.show_progress = false;
    } catch (assignErr) {
        // Getter-only lock already active.
    }
}

/**
 * ✅ SETUP MOVE DEPENDENCIES TOGGLE
 * Controls whether dependencies move manually when tasks are dragged
 */
function setupMoveDependenciesToggle() {
    var toggleEl = document.getElementById('move-dependencies-toggle');
    if (!toggleEl) {
        console.warn('Move dependencies toggle not found');
        return;
    }
    
    // Restore saved preference from localStorage (default: OFF)
    var savedPref = localStorage.getItem('moveDependencies');
    if (savedPref !== null) {
        moveDependenciesEnabled = savedPref === 'true';
    } else {
        moveDependenciesEnabled = false; // Default: OFF
    }
    toggleEl.checked = moveDependenciesEnabled;
    
    // Handle toggle changes
    toggleEl.addEventListener('change', function(e) {
        moveDependenciesEnabled = e.target.checked;
        localStorage.setItem('moveDependencies', moveDependenciesEnabled);
        
        // Show feedback message
        if (typeof gantt.message === 'function') {
            gantt.message({
                text: moveDependenciesEnabled 
                    ? '✅ ON: Dependent tasks will move with this task' 
                    : '⏸️ OFF: Dependent tasks will stay in place',
                type: moveDependenciesEnabled ? 'info' : 'warning',
                expire: 3000
            });
        }
        
    });
    
}

/**
 * ✅ MANUAL DEPENDENCY MOVEMENT
 * Implements dependency movement for GPL version (auto-scheduling is PRO only)
 */
function setupManualDependencyMovement() {
    var taskOriginalDates = {};
    var isMovingDependencies = false; // Flag to prevent re-entrant calls
    var moveMode = (gantt.config.drag_mode && gantt.config.drag_mode.move) ? gantt.config.drag_mode.move : 'move';
    
    // Store original dates before drag
    gantt.attachEvent("onBeforeTaskDrag", function(id, mode, e) {
        var task = gantt.getTask(id);
        if (isMilestoneTask(task) && mode !== moveMode) {
            return false;
        }

        if (!moveDependenciesEnabled || isMovingDependencies) return true;
        
        taskOriginalDates[id] = {
            start: new Date(task.start_date),
            end: new Date(task.end_date)
        };
        return true;
    });

    // Milestones remain point-in-time markers while moving horizontally.
    gantt.attachEvent("onTaskDrag", function(id, mode, task, original) {
        if (isMilestoneTask(task) && mode === moveMode) {
            normalizeMilestoneTask(task);
        }
        return true;
    });
    
    // Move dependent tasks after drag completes
    gantt.attachEvent("onAfterTaskDrag", function(id, mode, e) {
        
        // Prevent re-entrant calls when we're already moving dependencies
        if (isMovingDependencies) {
            return;
        }

        var task = gantt.isTaskExists(id) ? gantt.getTask(id) : null;
        if (task && task.parent) {
            recalcParentDuration(task);
        }
        
        if (!moveDependenciesEnabled || !taskOriginalDates[id]) {
            recalcMilestonesDrivenByTask(id);
            delete taskOriginalDates[id];
            return;
        }
        
        var originalStart = taskOriginalDates[id].start;
        var newStart = task ? task.start_date : originalStart;
        
        // Calculate time difference
        var timeDiff = newStart - originalStart;
        
        if (timeDiff === 0) {
            recalcMilestonesDrivenByTask(id);
            delete taskOriginalDates[id];
            return;
        }
        
        
        // Set flag to prevent re-entrant calls
        isMovingDependencies = true;
        
        // Find all tasks that depend on this task (successors)
        var movedTasks = moveSuccessorTasks(id, timeDiff);
        
        // Clear flag
        isMovingDependencies = false;
        
        if (movedTasks.length > 0) {
            gantt.message({
                text: '✅ Moved ' + movedTasks.length + ' dependent task(s)',
                type: 'info',
                expire: 2000
            });
        }

        recalcMilestonesDrivenByTask(id);
        movedTasks.forEach(function(movedTaskId) {
            recalcMilestonesDrivenByTask(movedTaskId);
            if (gantt.isTaskExists(movedTaskId)) {
                var movedTask = gantt.getTask(movedTaskId);
                if (movedTask && movedTask.parent) {
                    recalcParentDuration(movedTask);
                }
            }
        });
        
        delete taskOriginalDates[id];
    });
    
}

/**
 * Move all successor tasks (tasks that depend on this task)
 * @param {number} taskId - ID of the task that was moved
 * @param {number} timeDiff - Time difference in milliseconds
 * @returns {array} Array of moved task IDs
 */
function moveSuccessorTasks(taskId, timeDiff) {
    var movedTasks = [];
    var processed = {};
    var originalDates = {}; // Store original dates BEFORE any movement
    
    // First pass: Find all successors and store their original dates
    function findAllSuccessors(id) {
        if (processed[id]) return;
        processed[id] = true;
        
        var links = gantt.getLinks();
        var successors = links.filter(function(link) {
            return link.source == id;
        });
        
        successors.forEach(function(link) {
            var targetTask = gantt.getTask(link.target);
            
            // Store original dates if not already stored
            if (!originalDates[link.target]) {
                originalDates[link.target] = {
                    start: new Date(targetTask.start_date),
                    end: new Date(targetTask.end_date)
                };
            }
            
            // Recursively find successors
            findAllSuccessors(link.target);
        });
    }
    
    // Second pass: Move all successors using their stored original dates
    function moveAllSuccessors() {
        for (var taskId in originalDates) {
            var task = gantt.getTask(taskId);
            var original = originalDates[taskId];
            
            // Calculate new dates from ORIGINAL dates + offset
            var newStart = new Date(original.start.getTime() + timeDiff);
            var newEnd = new Date(original.end.getTime() + timeDiff);
            
            // Update the task silently
            task.start_date = newStart;
            task.end_date = newEnd;
            gantt.refreshTask(taskId);
            
            movedTasks.push(taskId);
        }
    }
    
    // Execute: find all, then move all
    findAllSuccessors(taskId);
    moveAllSuccessors();
    gantt.render();
    
    return movedTasks;
}

function loadGanttData(data) {
    var normalized = normalizeGanttData(data);
    var tasks = normalized.data;
    var links = normalized.links;
    var resources = normalized.resources;

    window.ganttTaskSearchVisibilityMap = null;
    window.ganttTaskSearchCacheCount = -1;

    try {
        gantt.parse({data: tasks, links: links});
    } catch (err) {
        console.error('Failed to parse Gantt data:', err);
        gantt.parse({data: [], links: []});
        tasks = [];
        links = [];
        resources = [];
    }
    
    gantt.eachTask(function (t) {
        if (t.parent === undefined || t.parent === null) {
            t.parent = 0;       // treat as top-level
        }
    });
    
    updateSprintListFromTasks(tasks || []);
    
    // Update workload panel
    updateWorkloadPanel(tasks, resources);
    
    // ✅ Auto-adjust parent durations after parsing data
    setTimeout(function() {
        recalcAllParentDurations();
    }, 100);
}

function parseDateValue(value) {
    if (!value) return null;
    if (value instanceof Date) return new Date(value.getTime());

    // Parse Kanboard-style date strings in local time to avoid UTC shifts.
    if (typeof value === 'string') {
        var raw = value.trim();
        var match = raw.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
        if (match) {
            var year = parseInt(match[1], 10);
            var month = parseInt(match[2], 10) - 1;
            var day = parseInt(match[3], 10);
            var hour = parseInt(match[4] || '0', 10);
            var minute = parseInt(match[5] || '0', 10);
            var second = parseInt(match[6] || '0', 10);
            return new Date(year, month, day, hour, minute, second, 0);
        }
    }

    var date = new Date(value);
    if (isNaN(date.getTime())) return null;
    return date;
}

function toDayStart(dateValue) {
    var date = parseDateValue(dateValue) || new Date();
    date.setHours(0, 0, 0, 0);
    return date;
}

function formatDateValue(date) {
    if (!date) {
        date = new Date();
    }
    if (typeof gantt !== 'undefined' && gantt.date && gantt.date.date_to_str && gantt.config) {
        return gantt.date.date_to_str(gantt.config.date_format)(date);
    }
    return date.toISOString().slice(0, 16).replace('T', ' ');
}

function normalizeTask(task) {
    if (!task || typeof task !== 'object') return null;
    if (task.id === undefined || task.id === null || task.id === '') return null;

    var normalized = {};
    for (var key in task) {
        if (Object.prototype.hasOwnProperty.call(task, key)) {
            normalized[key] = task[key];
        }
    }

    var i18n = getGanttI18n();
    var explicitTaskType = (task.task_type || '').toString();
    var isMilestone = explicitTaskType === 'milestone' || task.type === 'milestone' || hasMilestoneFlag(task.is_milestone);
    if (explicitTaskType === 'task' || explicitTaskType === 'sprint') {
        isMilestone = false;
    }
    var duration = parseInt(task.duration, 10);
    if (isMilestone) {
        duration = 0;
    } else if (!duration || duration < 1) {
        duration = 1;
    }

    var startDateObj = toDayStart(task.start_date);
    var endDateObj = parseDateValue(task.end_date);
    if (endDateObj) {
        endDateObj = toDayStart(endDateObj);
    }
    if (!endDateObj) {
        endDateObj = isMilestone ? new Date(startDateObj) : new Date(startDateObj.getTime() + duration * 86400000);
    }
    if (!isMilestone && endDateObj.getTime() <= startDateObj.getTime()) {
        endDateObj = new Date(startDateObj.getTime() + duration * 86400000);
    }
    if (isMilestone) {
        endDateObj = new Date(startDateObj);
    }

    normalized.text = task.text || task.name || '(Untitled)';
    normalized.start_date = formatDateValue(startDateObj);
    normalized.end_date = formatDateValue(endDateObj);
    normalized.duration = duration;

    var progress = 0;
    if (typeof task.progress === 'number') {
        progress = task.progress;
    } else if (typeof task.progress === 'string' && task.progress !== '') {
        var parsedProgress = parseFloat(task.progress);
        if (!isNaN(parsedProgress)) {
            progress = parsedProgress;
        }
    }
    normalized.progress = Math.max(0, Math.min(1, progress));

    if (task.parent === undefined || task.parent === null || task.parent === '') {
        normalized.parent = 0;
    }

    normalized.task_type = explicitTaskType || (isMilestone ? 'milestone' : 'task');
    if (normalized.task_type !== 'task' && normalized.task_type !== 'milestone' && normalized.task_type !== 'sprint') {
        normalized.task_type = isMilestone ? 'milestone' : 'task';
    }
    normalized.type = normalized.task_type === 'sprint' ? 'project' : (normalized.task_type === 'milestone' ? 'milestone' : 'task');
    normalized.is_milestone = normalized.task_type === 'milestone';
    normalized.priority = task.priority || 'medium';
    if (normalized.priority === 'normal') {
        normalized.priority = 'medium';
    }

    if (normalized.is_milestone) {
        normalized.task_type = 'milestone';
        normalized.type = 'milestone';
        normalized.end_date = normalized.start_date;
        normalized.duration = 0;
        normalized.color = '#27ae60';
    }

    if (!normalized.assignee) normalized.assignee = i18n.unassigned || '';
    if (!normalized.group) normalized.group = 'Ungrouped';
    if (!normalized.sprint) normalized.sprint = i18n.no_sprint || '';

    if (normalized.owner_id === undefined || normalized.owner_id === null) normalized.owner_id = 0;
    if (normalized.category_id === undefined || normalized.category_id === null) normalized.category_id = 0;
    // Hard override: non-milestone tasks are always editable/resizable.
    normalized.readonly = normalized.is_milestone;

    return normalized;
}

function normalizeGanttData(data) {
    var normalized = {data: [], links: [], resources: []};
    if (!data) return normalized;

    if (Array.isArray(data)) {
        normalized.data = data;
    } else {
        normalized.data = Array.isArray(data.data) ? data.data : [];
        normalized.links = Array.isArray(data.links) ? data.links : [];
        normalized.resources = Array.isArray(data.resources) ? data.resources : [];
    }

    normalized.data = normalized.data.map(normalizeTask).filter(Boolean);

    normalized.links = normalized.links.filter(function(link) {
        if (!link || typeof link !== 'object') return false;
        if (link.source === undefined || link.target === undefined) return false;
        if (link.source === null || link.target === null) return false;
        return true;
    });

    return normalized;
}

function handleCreateSprintShortcut() {
    try {
        var params = new URLSearchParams(window.location.search || '');
        if (params.get('create_sprint') === '1') {
            window.__sprintShortcutMode = true;
            setTimeout(function() {
                var i18n = getGanttI18n();
                var initialData = {
                    text: i18n.new_sprint || '',
                    task_type: 'sprint',
                    type: 'project',
                    color: '#9b59b6',
                    child_tasks: []
                };
                var newId = gantt.createTask(initialData, 0);
                if (newId && gantt.isTaskExists(newId)) {
                    var newTask = gantt.getTask(newId);
                    newTask.task_type = 'sprint';
                    newTask.type = 'project';
                    newTask.color = '#9b59b6';
                    newTask.child_tasks = [];
                    gantt.showLightbox(newId);
                }
            }, 600);
            
            params.delete('create_sprint');
            var query = params.toString();
            var newUrl = window.location.pathname + (query ? '?' + query : '');
            window.history.replaceState({}, document.title, newUrl);
        }
    } catch (err) {
        console.warn('Failed to handle sprint shortcut', err);
    }
}

// ===== KB_Workload_Busyness: Calculate workload status per assignee =====
function shouldCountUnassignedTasks() {
    var saved = localStorage.getItem('ganttIncludeUnassigned');
    if (saved !== null) {
        return saved !== 'false';
    }

    var toggle = document.getElementById('include-unassigned-toggle');
    if (toggle) {
        return !!toggle.checked;
    }

    return true;
}

function isGroupingHeaderTask(task) {
    if (!task) {
        return false;
    }

    var type = String(task.type || '').toLowerCase();
    var taskType = String(task.task_type || '').toLowerCase();
    if (type !== 'project') {
        return false;
    }

    // Sprint rows are real tasks, not synthetic grouping headers.
    if (taskType === 'sprint') {
        return false;
    }

    var ownerId = parseInt(task.owner_id, 10) || 0;
    var hasAssignee = !!(task.assignee && String(task.assignee).trim() !== '');
    return ownerId === 0 && !hasAssignee;
}

function isTaskUnassigned(task) {
    if (!task) {
        return false;
    }

    var ownerIdRaw = task.owner_id;
    if (ownerIdRaw !== undefined && ownerIdRaw !== null && ownerIdRaw !== '') {
        return (parseInt(ownerIdRaw, 10) || 0) === 0;
    }

    var assignee = (task.assignee || '').toString().trim();
    if (!assignee) {
        return true;
    }

    var i18n = getGanttI18n();
    var unassignedLabel = (i18n.unassigned || 'Unassigned').toString().trim().toLowerCase();
    return assignee.toLowerCase() === unassignedLabel;
}

function isAlwaysVisibleTaskForUnassignedFilter(task) {
    if (!task) {
        return false;
    }

    if (isMilestoneTask(task)) {
        return true;
    }

    var taskType = String(task.task_type || '').toLowerCase();
    return taskType === 'sprint';
}

function shouldDisplayTaskWithUnassignedToggle(task) {
    if (isGroupingHeaderTask(task)) {
        return true;
    }
    if (isAlwaysVisibleTaskForUnassignedFilter(task)) {
        return true;
    }
    if (shouldCountUnassignedTasks()) {
        return true;
    }
    return !isTaskUnassigned(task);
}

function shouldDisplayTaskWithTaskSearch(taskId) {
    var searchTerm = normalizeTaskSearchTerm(window.ganttTaskSearchTerm);
    if (!searchTerm) {
        return true;
    }

    if (typeof gantt !== 'undefined' && gantt && typeof gantt.getTaskCount === 'function') {
        var taskCount = gantt.getTaskCount();
        if (!window.ganttTaskSearchVisibilityMap || window.ganttTaskSearchCacheCount !== taskCount) {
            refreshTaskSearchVisibilityMap();
        }
    } else if (!window.ganttTaskSearchVisibilityMap) {
        refreshTaskSearchVisibilityMap();
    }

    var visibleMap = window.ganttTaskSearchVisibilityMap || {};
    return !!visibleMap[String(taskId)];
}

function shouldCountTaskInWorkload(task) {
    if (isGroupingHeaderTask(task)) {
        return false;
    }
    if (!shouldDisplayTaskWithUnassignedToggle(task)) {
        return false;
    }
    return true;
}

function normalizeWorkloadMetricMode(value) {
    return value === 'effort' ? 'effort' : 'count';
}

function getWorkloadMetricMode() {
    window.workloadMetricMode = normalizeWorkloadMetricMode(window.workloadMetricMode || localStorage.getItem('ganttWorkloadMetricMode'));
    return window.workloadMetricMode;
}

function getWorkloadThresholdConfig() {
    var mode = getWorkloadMetricMode();
    if (mode === 'effort') {
        return {
            availableMax: 16,
            busyMax: 32,
            legendLabels: {
                available: '0-16h',
                busy: '17-32h',
                overloaded: '33h+'
            },
            columnHeader: 'Planned Hours',
            panelTitle: 'Estimated Effort per Person - Capacity Summary'
        };
    }

    return {
        availableMax: 2,
        busyMax: 5,
        legendLabels: {
            available: '0-2',
            busy: '3-5',
            overloaded: '6+'
        },
        columnHeader: 'Task Count',
        panelTitle: 'Tasks per Person - Workload Summary'
    };
}

function updateWorkloadLegendThresholdLabels() {
    var thresholdConfig = getWorkloadThresholdConfig();
    var titleNode = document.getElementById('workload-panel-title');
    if (titleNode) {
        titleNode.textContent = thresholdConfig.panelTitle;
    }

    var availableBadge = document.querySelector('.workload-threshold-item[data-workload-filter="workload-available"] .workload-badge');
    var busyBadge = document.querySelector('.workload-threshold-item[data-workload-filter="workload-busy"] .workload-badge');
    var overloadedBadge = document.querySelector('.workload-threshold-item[data-workload-filter="workload-overloaded"] .workload-badge');

    if (availableBadge) {
        availableBadge.textContent = thresholdConfig.legendLabels.available;
    }
    if (busyBadge) {
        busyBadge.textContent = thresholdConfig.legendLabels.busy;
    }
    if (overloadedBadge) {
        overloadedBadge.textContent = thresholdConfig.legendLabels.overloaded;
    }
}

function toPositiveNumber(value) {
    var n = parseFloat(value);
    if (!isFinite(n) || n <= 0) {
        return 0;
    }
    return n;
}

function getTaskEstimatedEffortHours(task) {
    if (!task || typeof task !== 'object') {
        return 0;
    }

    var effort = toPositiveNumber(task.effort_estimated);
    if (effort > 0) {
        return effort;
    }

    effort = toPositiveNumber(task.time_estimated);
    if (effort > 0) {
        return effort;
    }

    return 0;
}

function getWorkloadStatusClass(metricValue) {
    var thresholds = getWorkloadThresholdConfig();
    if (metricValue > thresholds.busyMax) {
        return 'workload-overloaded';
    }
    if (metricValue > thresholds.availableMax) {
        return 'workload-busy';
    }
    return 'workload-available';
}

function getWorkloadStatusLabel(statusClass) {
    if (statusClass === 'workload-overloaded') {
        return 'Overloaded';
    }
    if (statusClass === 'workload-busy') {
        return 'Busy';
    }
    return 'Available';
}

function getWorkloadMetricValueForPerson(person) {
    var mode = getWorkloadMetricMode();
    if (mode === 'effort') {
        return person.effortHours || 0;
    }
    return person.taskCount || 0;
}

function formatWorkloadMetricValue(value) {
    var mode = getWorkloadMetricMode();
    if (mode === 'effort') {
        var roundedHours = Math.round(value * 10) / 10;
        return (roundedHours % 1 === 0 ? roundedHours.toFixed(0) : roundedHours.toFixed(1)) + 'h';
    }
    return String(Math.round(value));
}

function formatTaskEffortLabel(value) {
    if (!(value > 0)) {
        return '';
    }
    var roundedHours = Math.round(value * 10) / 10;
    return (roundedHours % 1 === 0 ? roundedHours.toFixed(0) : roundedHours.toFixed(1)) + 'h';
}

function calculateWorkloadStatus(tasks) {
    var workloadMap = {};
    var metricMode = getWorkloadMetricMode();
    
    tasks.forEach(function(task) {
        if (!shouldCountTaskInWorkload(task)) {
            return;
        }

        var ownerId = parseInt(task.owner_id, 10) || 0;
        var i18n = getGanttI18n();
        var assignee = task.assignee || getUserLabelById(ownerId) || i18n.unassigned || '';
        
        if (!workloadMap[ownerId]) {
            workloadMap[ownerId] = {
                name: assignee,
                tasks: [],
                taskCount: 0,
                effortHours: 0,
                unestimatedCount: 0
            };
        }

        var taskEffortHours = getTaskEstimatedEffortHours(task);
        
        workloadMap[ownerId].tasks.push({
            id: task.id,
            text: task.text,
            start: task.start_date,
            end: task.end_date,
            effortHours: taskEffortHours
        });
        workloadMap[ownerId].taskCount++;
        workloadMap[ownerId].effortHours += taskEffortHours;
        if (taskEffortHours <= 0) {
            workloadMap[ownerId].unestimatedCount++;
        }
    });
    
    // Calculate workload status for each person
    var statusMap = {};
    for (var ownerId in workloadMap) {
        var person = workloadMap[ownerId];
        var metricValue = metricMode === 'effort' ? person.effortHours : person.taskCount;
        var status = getWorkloadStatusClass(metricValue);
        statusMap[ownerId] = status;
    }
    
    // Update global map
    window.workloadStatusMap = statusMap;
    
    return workloadMap;
}

// ===== KB_Workload_Busyness: Get CSS class for task border =====
function getWorkloadClassForTask(task) {
    if (!task || !task.owner_id) return '';
    return window.workloadStatusMap[task.owner_id] || '';
}

// ===== KB_Workload_Busyness: Update workload panel display =====
function updateWorkloadPanel(tasks, resources) {
    var workloadContent = document.getElementById('workload-content');
    if (!workloadContent) return;

    updateWorkloadLegendThresholdLabels();
    
    // Calculate workload status (updates global map)
    var workloadMap = calculateWorkloadStatus(tasks);
    var metricMode = getWorkloadMetricMode();
    var thresholdConfig = getWorkloadThresholdConfig();
    
    // Build HTML table
    var html = '<table class="workload-table">';
    html += '<thead><tr>';
    html += '<th class="workload-col-person">Person</th>';
    html += '<th class="workload-col-count" style="text-align: center;">' + thresholdConfig.columnHeader + '</th>';
    html += '<th class="workload-col-status" style="text-align: center;">Workload</th>';
    html += '<th class="workload-col-tasks">Tasks</th>';
    html += '</tr></thead>';
    html += '<tbody>';
    
    var workloadEntries = Object.values(workloadMap);
    var activeFilter = normalizeWorkloadLegendFilter(window.workloadLegendFilter);
    if (activeFilter !== 'all') {
        workloadEntries = workloadEntries.filter(function(person) {
            return getWorkloadStatusClass(getWorkloadMetricValueForPerson(person)) === activeFilter;
        });
    }
    
    if (workloadEntries.length === 0) {
        var emptyStateText = activeFilter === 'all'
            ? 'No tasks assigned'
            : 'No people match the selected workload filter';
        html += '<tr><td colspan="4" class="workload-empty-state">' + emptyStateText + '</td></tr>';
    } else {
        workloadEntries.sort(function(a, b) {
            return getWorkloadMetricValueForPerson(b) - getWorkloadMetricValueForPerson(a);
        });

        workloadEntries.forEach(function(person) {
            var metricValue = getWorkloadMetricValueForPerson(person);
            var badgeClass = getWorkloadStatusClass(metricValue);
            var statusText = getWorkloadStatusLabel(badgeClass);
            var metricText = formatWorkloadMetricValue(metricValue);
            
            html += '<tr class="workload-row">';
            html += '<td class="workload-person-cell"><strong class="workload-person-name">' + person.name + '</strong></td>';
            html += '<td class="workload-count-cell" style="text-align: center;"><span class="workload-badge ' + badgeClass + '">' + metricText + '</span>';
            if (metricMode === 'effort') {
                html += '<div class="workload-metric-note">' + person.taskCount + ' tasks';
                if (person.unestimatedCount > 0) {
                    html += ' (' + person.unestimatedCount + ' unestimated)';
                }
                html += '</div>';
            }
            html += '</td>';
            html += '<td class="workload-status-cell" style="text-align: center;"><span class="workload-status-pill ' + badgeClass + '">' + statusText + '</span></td>';
            html += '<td class="workload-tasks-cell"><div class="workload-task-list">';
            
            person.tasks.forEach(function(task) {
                html += '<span class="workload-task-item">';
                html += task.text;
                if (metricMode === 'effort' && task.effortHours > 0) {
                    html += ' (' + formatTaskEffortLabel(task.effortHours) + ')';
                }
                html += '</span>';
            });
            
            html += '</div></td>';
            html += '</tr>';
        });
    }
    
    html += '</tbody></table>';
    
    workloadContent.innerHTML = html;
    applyWorkloadLegendFilterState();

    // Refresh task bars so new workload classes (busyness borders) are applied immediately.
    if (typeof gantt !== 'undefined' && typeof gantt.eachTask === 'function' && typeof gantt.refreshTask === 'function') {
        gantt.eachTask(function(task) {
            if (task && task.id !== undefined && task.id !== null) {
                gantt.refreshTask(task.id);
            }
        });
    }
}

//new
// Simple zoom configuration - ORIGINAL
// ✅ Restore saved zoom level from localStorage (survives page reloads)
var savedZoomLevel = localStorage.getItem('ganttZoomLevel');
var currentZoomLevel = savedZoomLevel !== null ? parseInt(savedZoomLevel, 10) : 1; // Default to day view (level 1)

var zoomLevels = [
    { name: "hour", scales: [{unit: "day", format: "%d %M"}, {unit: "hour", format: "%H"}] },
    { name: "day", scales: [{unit: "week", format: "Week #%W"}, {unit: "day", format: "%d %M"}] },
    { name: "week", scales: [{unit: "month", format: "%F"}, {unit: "week", format: "W%W"}] },
    { name: "month", scales: [{unit: "year", format: "%Y"}, {unit: "month", format: "%M"}] }
];

// ===== KB_Zoom_And_Views: Smart zoom in/out =====
function smartZoom(direction) {
    var newLevel = direction === 'in' ? 
        Math.max(0, currentZoomLevel - 1) : 
        Math.min(zoomLevels.length - 1, currentZoomLevel + 1);
    
    if (newLevel === currentZoomLevel) return;
    
    
    // Save center date to maintain position
    var scrollState = gantt.getScrollState();
    var centerDate = gantt.dateFromPos(scrollState.x + scrollState.width / 2);
    
    // Apply zoom
    gantt.config.scales = zoomLevels[newLevel].scales;
    gantt.render();
    currentZoomLevel = newLevel;
    
    // ✅ Save zoom level to localStorage so it survives page reloads
    localStorage.setItem('ganttZoomLevel', currentZoomLevel);
    
    // ✅ Clear view mode from localStorage (zoom buttons override view mode buttons)
    localStorage.removeItem('ganttViewMode');
    
    
    // Restore center position
    if (centerDate) {
        var newPos = gantt.posFromDate(centerDate);
        gantt.scrollTo(newPos - scrollState.width / 2, scrollState.y);
    }
}

// ===== KB_Zoom_And_Views: Fit-to-screen auto zoom =====
function smartFitToScreen() {
    var tasks = gantt.getTaskByTime();
    if (tasks.length === 0) {
        return;
    }
    
    // Find actual date range across all visible tasks
    var minDate = null, maxDate = null;
    tasks.forEach(function(task) {
        var start = task.start_date;
        var end = task.end_date || gantt.calculateEndDate(start, task.duration);
        if (!minDate || start < minDate) minDate = start;
        if (!maxDate || end > maxDate) maxDate = end;
    });
    
    if (!minDate || !maxDate) {
        return;
    }
    
    // Add padding (10% on each side)
    var diff = (maxDate - minDate) / 10;
    var paddedMinDate = new Date(minDate.getTime() - diff);
    var paddedMaxDate = new Date(maxDate.getTime() + diff);
    
    // Calculate best zoom level based on available space
    var container = document.getElementById('dhtmlx-gantt-chart');
    if (!container) return;
    
    var availableWidth = container.offsetWidth - (gantt.config.grid_width || 400);
    var totalDays = (paddedMaxDate - paddedMinDate) / (1000 * 60 * 60 * 24);
    var pixelsPerDay = availableWidth / totalDays;
    
    // Choose appropriate zoom level
    // hour: >100px/day, day: >30px/day, week: >10px/day, month: else
    var level;
    if (pixelsPerDay > 100) {
        level = 0; // Hour view
    } else if (pixelsPerDay > 30) {
        level = 1; // Day view
    } else if (pixelsPerDay > 10) {
        level = 2; // Week view
    } else {
        level = 3; // Month view
    }
    
    // Apply zoom level
    gantt.config.scales = zoomLevels[level].scales;
    currentZoomLevel = level;
    gantt.render();
    
    // Scroll to show the first task (left edge)
    setTimeout(function() {
        gantt.showDate(minDate);
    }, 100);
    
    // Show success message
    if (typeof gantt.message === 'function') {
        gantt.message({
            text: '📐 Fit to screen: ' + zoomLevels[level].name + ' view',
            type: 'info',
            expire: 2000
        });
    }
}
//new

function getTaskEffectiveEndDate(task) {
    if (!task) return null;
    if (task.end_date) {
        var parsedEnd = new Date(task.end_date);
        if (!isNaN(parsedEnd.getTime())) {
            return parsedEnd;
        }
    }
    if (!task.start_date) return null;
    var parsedStart = new Date(task.start_date);
    if (isNaN(parsedStart.getTime())) {
        return null;
    }
    return gantt.calculateEndDate(parsedStart, task.duration || 1);
}

function collectMilestoneDriverEndDates(milestoneId) {
    var driverDates = [];
    if (!gantt || !gantt.isTaskExists(milestoneId)) {
        return driverDates;
    }

    // Driver 1: direct children
    var children = gantt.getChildren(milestoneId) || [];
    for (var i = 0; i < children.length; i++) {
        var childId = children[i];
        if (!gantt.isTaskExists(childId)) continue;
        var childTask = gantt.getTask(childId);
        var childEnd = getTaskEffectiveEndDate(childTask);
        if (childEnd) {
            driverDates.push(childEnd);
        }
    }

    // Driver 2: incoming dependency links (source -> milestone)
    var links = gantt.getLinks() || [];
    for (var j = 0; j < links.length; j++) {
        var link = links[j];
        if (!link) continue;
        if (String(link.target) !== String(milestoneId)) continue;
        if (String(link.source) === String(milestoneId)) continue;
        if (!gantt.isTaskExists(link.source)) continue;
        var sourceTask = gantt.getTask(link.source);
        var sourceEnd = getTaskEffectiveEndDate(sourceTask);
        if (sourceEnd) {
            driverDates.push(sourceEnd);
        }
    }

    return driverDates;
}

function recalcMilestoneFromDriversById(milestoneId) {
    if (!gantt || !gantt.isTaskExists(milestoneId)) {
        return false;
    }
    var milestone = gantt.getTask(milestoneId);
    if (!isMilestoneTask(milestone)) {
        return false;
    }

    var driverDates = collectMilestoneDriverEndDates(milestoneId);
    if (driverDates.length === 0) {
        return false;
    }

    var maxEnd = new Date(driverDates[0]);
    for (var i = 1; i < driverDates.length; i++) {
        if (driverDates[i] > maxEnd) {
            maxEnd = new Date(driverDates[i]);
        }
    }

    var changed = false;
    var currentStart = parseDateValue(milestone.start_date);
    var currentEnd = parseDateValue(milestone.end_date);
    var maxTime = maxEnd.getTime();

    if (!currentStart || currentStart.getTime() !== maxTime) {
        milestone.start_date = new Date(maxEnd);
        changed = true;
    }
    if (!currentEnd || currentEnd.getTime() !== maxTime) {
        milestone.end_date = new Date(maxEnd);
        changed = true;
    }
    if (milestone.duration !== 0) {
        milestone.duration = 0;
        changed = true;
    }

    if (changed) {
        normalizeMilestoneTask(milestone);
        gantt.refreshTask(milestoneId);
        gantt.updateTask(milestoneId);
    }

    return changed;
}

function recalcMilestonesDrivenByTask(taskId) {
    if (taskId === undefined || taskId === null) {
        return;
    }
    var links = gantt.getLinks() || [];
    var milestoneIds = {};
    for (var i = 0; i < links.length; i++) {
        var link = links[i];
        if (!link) continue;
        if (String(link.source) !== String(taskId)) continue;
        if (!gantt.isTaskExists(link.target)) continue;
        var maybeMilestone = gantt.getTask(link.target);
        if (isMilestoneTask(maybeMilestone)) {
            milestoneIds[link.target] = true;
        }
    }
    Object.keys(milestoneIds).forEach(function(milestoneId) {
        recalcMilestoneFromDriversById(milestoneId);
    });
}

function recalcAllDrivenMilestones() {
    gantt.eachTask(function(task) {
        if (task && isMilestoneTask(task)) {
            recalcMilestoneFromDriversById(task.id);
        }
    });
}

/**
 * Auto-adjust sprint/milestone parent dates from direct children.
 * Sprints span children; milestones snap to latest driven end date.
 */
function recalcParentDuration(childTask) {
    if (!childTask || !childTask.parent) return;

    var parentId = childTask.parent;
    if (!gantt.isTaskExists(parentId)) return;

    var parent = gantt.getTask(parentId);
    if (!parent) return;
    
    var parentIsSprint = isSprintTask(parent);
    if (isMilestoneTask(parent)) {
        recalcMilestoneFromDriversById(parentId);
        return;
    }
    if (!parentIsSprint) {
        return;
    }

    // Gather all direct children of this sprint
    var children = gantt.getChildren(parentId).map(function(id) {
        return gantt.getTask(id);
    }).filter(function(task) {
        return !!task;
    });

    if (children.length === 0) return;

    // Compute earliest start and latest end among children.
    var minStart = new Date(children[0].start_date);
    var firstEnd = children[0].end_date ? new Date(children[0].end_date) : gantt.calculateEndDate(children[0].start_date, children[0].duration || 1);
    var maxEnd = new Date(firstEnd);
    for (var i = 1; i < children.length; i++) {
        var c = children[i];
        var childStart = new Date(c.start_date);
        var childEnd = c.end_date ? new Date(c.end_date) : gantt.calculateEndDate(c.start_date, c.duration || 1);
        if (childStart < minStart) minStart = childStart;
        if (childEnd > maxEnd) maxEnd = childEnd;
    }

    var changed = false;
    if (+minStart !== +parent.start_date) {
        parent.start_date = new Date(minStart);
        changed = true;
    }
    if (+maxEnd !== +parent.end_date) {
        parent.end_date = new Date(maxEnd);
        changed = true;
    }

    if (changed) {
        gantt.refreshTask(parentId);
        gantt.updateTask(parentId);
    }
}

/**
 * Recalculate all parent spans after data load (sprints + milestones).
 */
function recalcAllParentDurations() {
    gantt.eachTask(function(task) {
        if (task && task.parent) {
            recalcParentDuration(task);
        }
    });
    recalcAllDrivenMilestones();
    gantt.render();
}

function setupGanttEventHandlers() {
    // Bind once guard
    if (window.__ganttHandlersBound) {
        return;
    }
    window.__ganttHandlersBound = true;

    // de-duped toast helper (global-ish)
    if (!window.singleToast) {
        let __lastToast = { text: "", at: 0 };
        window.singleToast = function(text) {
            const now = Date.now();
            if (text === __lastToast.text && now - __lastToast.at < 1000) return;
            __lastToast = { text, at: now };
            gantt.message({ type: "warning", text, expire: 1500 });
        };
    }

    // Keep milestones on their current row (horizontal timeline dragging only).
    gantt.attachEvent("onBeforeTaskMove", function(id, parent, tindex) {
        if (!gantt.isTaskExists(id)) {
            return true;
        }
        var task = gantt.getTask(id);
        if (!isMilestoneTask(task)) {
            return true;
        }
        var currentParent = task.parent || 0;
        var targetParent = parent || 0;
        return String(currentParent) === String(targetParent);
    });

    // Data processor for CRUD operations - URLs will be set by template
    if (typeof window.ganttUrls !== 'undefined' && window.ganttUrls.update) {
        
        // Use simplified event-based approach instead of data processor
        // ---- same-level rule helpers ----
    function _parentOf(task){
        return (task && task.parent != null && task.parent !== undefined) ? task.parent : 0;
    }
    function _sameLevelAllowed(a, b){
        const pa = _parentOf(a);
        const pb = _parentOf(b);
        // allowed: both top-level OR both children of the same parent
        return (pa === 0 && pb === 0) || (pa !== 0 && pa === pb);
    }
    
    // ===== KB_Task_Dependencies: Link validation (same-level, circular, sprint rules) =====
    
    // Check for circular dependency (A→B and B→A)
    function _isCircularLink(link) {
        var links = gantt.getLinks();
        for (var i = 0; i < links.length; i++) {
            var l = links[i];
            if (String(l.source) === String(link.target) &&
                String(l.target) === String(link.source)) {
                return true;
            }
        }
        return false;
    }
    
    // dhtmlx built-in validator (runs before adding the link)
    gantt.attachEvent("onLinkValidation", function(link){
        const s = gantt.getTask(link.source);
        const t = gantt.getTask(link.target);
        
        // Rule 1: Prevent sprints from being linked (source or target)
        if (s.task_type === 'sprint' || t.task_type === 'sprint') {
            singleToast("Sprints cannot be linked to other tasks");
            return false;
        }
        
        // Rule 2: Same-level check
        const ok = _sameLevelAllowed(s, t);
        if (!ok) {
            singleToast("Rule: only siblings or top-level tasks can be linked.");
            return false;
        }
        
        // Rule 3: Circular dependency check
        if (_isCircularLink(link)) {
            singleToast("Circular dependency detected");
            return false;
        }
        
        return true;
      });
    
        // Handle task creation
        gantt.attachEvent("onAfterTaskAdd", function(id, task) {
            
            // Check if this is actually an existing task that DHTMLX mistakenly thinks is new
            // (This happens after the inline sprint flow)
            if (window.__forceUpdateTaskId === id) {
                window.__forceUpdateTaskId = null;
                
                // Send to update endpoint instead
                var formattedStartDate = gantt.date.date_to_str(gantt.config.date_format)(task.start_date);
                var formattedEndDate = gantt.date.date_to_str(gantt.config.date_format)(task.end_date);
                
            fetch(window.ganttUrls.update, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        id: id,
                        text: task.text,
                        start_date: formattedStartDate,
                        end_date: formattedEndDate,
                        priority: task.priority || 'medium',
                        owner_id: task.owner_id || 0,
                        category_id: task.category_id || 0,
                        task_type: task.task_type || 'task',
                        color: task.color || null,
                        child_tasks: task.child_tasks || [],
                        is_milestone: hasMilestoneFlag(task.is_milestone) ? 1 : 0,
                        // progress: task.progress || 0,
                        sprint_id: task.sprint_id || 0
                    })
                })
                .then(response => response.json())
                .then(data => {
                })
                .catch(error => {
                    console.error('Error forcing update for task:', error);
                });
                
                return; // Don't proceed with CREATE logic
            }
            
            // Check if this is an inline sprint creation in progress
            // If so, don't send to server yet - wait for user to save or cancel
            if (window.__inlineSprintFlow && window.__inlineSprintFlow.sprintTempId === id) {
                // Don't mark as successfully created yet - wait for actual save
                // Don't send to server yet
                return;
            }
            
            // Mark this task as successfully created (used by onAfterLightbox to decide whether to remove unsaved tasks)
            successfullyCreatedTaskIds[id] = true;
            
            // Apply color based on type
            if (isMilestoneTask(task)) {
                normalizeMilestoneTask(task);
            } else if (isSprintTask(task)) {
                task.color = "#9b59b6";
            } else {
                task.color = getCategoryColorHex(task.category_id);
            }
            
            // Ensure assignee label is set
            task.assignee = getUserLabelById(task.owner_id);
            
            // Update workload
            updateWorkloadPanel(gantt.getTaskByTime(), []);
            
            // ✅ Check if this is a subtask (has a parent)
            var parentTaskId = task.parent;
            var isSubtask = parentTaskId && parentTaskId !== 0 && parentTaskId !== '0';
            
            if (isSubtask) {
            }
            
            // Send create request to server including all fields
            // ✅ Format dates as strings to preserve exact time
            var formattedStartDate = gantt.date.date_to_str(gantt.config.date_format)(task.start_date);
            var formattedEndDate = gantt.date.date_to_str(gantt.config.date_format)(task.end_date);
            
            
            fetch(window.ganttUrls.create, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    text: task.text,
                    start_date: formattedStartDate,
                    end_date: formattedEndDate,
                    priority: task.priority || 'medium',
                    owner_id: task.owner_id || 0,
                    category_id: task.category_id || 0,  // ✅ FIX: Include category_id
                    task_type: task.task_type || 'task',
                    child_tasks: task.child_tasks || [],
                    color: task.color || null,
                    is_milestone: hasMilestoneFlag(task.is_milestone) ? 1 : 0,
                    sprint_id: task.sprint_id || 0
                })
            })
            .then(response => response.json())
            .then(data => {
                if (data.result === 'ok' && data.id) {
                    // Update the task ID in Gantt with the server-assigned ID
                    gantt.changeTaskId(id, data.id);
                    
                    if (task.task_type === 'sprint') {
                        window.projectSprints = window.projectSprints || [];
                        var hasExisting = window.projectSprints.some(function(entry) {
                            return parseInt(entry.key, 10) === parseInt(data.id, 10);
                        });
                        if (!hasExisting) {
                            window.projectSprints.push({
                                key: parseInt(data.id, 10),
                                label: task.text || ('Sprint #' + data.id)
                            });
                            refreshSprintSectionOptions();
                        }
                    }
                    
                    if (window.__inlineSprintFlow && window.__inlineSprintFlow.sprintTempId === id) {
                        window.__inlineSprintFlow.sprintRealId = data.id;
                        window.__inlineSprintFlow.sprintTempId = data.id;
                        window.__inlineSprintFlow.pendingSprintId = data.id;
                        window.__inlineSprintFlow.pendingSprintName = task.text;
                    }
                    
            // ✅ If this is a subtask, create the internal link "is a child of"
                    if (isSubtask) {
                        
                        fetch(window.ganttUrls.createLink, {
                            method: 'POST',
                            headers: {'Content-Type': 'application/json'},
                            body: JSON.stringify({
                                source: data.id,     // Child task (the new subtask)
                                target: parentTaskId, // Parent task
                                type: 'child'        // 'child' = "is a child of" in Kanboard
                            })
                        })
                        .then(response => response.json())
                        .then(linkData => {
                            if (linkData.result !== 'ok') {
                                console.error('Failed to create internal link:', linkData.message);
                            }
                        })
                        .catch(error => {
                            console.error('Error creating internal link:', error);
                        });
                    }

                    if (window.__sprintShortcutMode && window.opener && !window.opener.closed && task.task_type === 'sprint') {
                        try {
                            window.opener.postMessage({
                                type: 'sprintCreated',
                                sprint: {
                                    id: data.id,
                    text: task.text
                                }
                            }, window.location.origin || '*');
                        } catch (postErr) {
                            console.warn('Failed to notify opener about sprint creation', postErr);
                        }
                        window.__sprintShortcutMode = false;
                        setTimeout(function() {
                            window.close();
                        }, 400);
                    }
                } else {
                    console.error('Failed to create task:', data.message);
                }
            })
            .catch(error => {
                console.error('Error creating task:', error);
            });
        });
        
        // ✅ Track tasks that need to be saved after auto-scheduling completes
        var tasksToSave = {};
        var saveTimeout = null;
        
        gantt.attachEvent("onAfterTaskUpdate", function(id, task) {
        
            // // If this is a parent task, do NOT allow it to be shorter than its children.
            // var childIds = gantt.getChildren(id);
            // if (childIds && childIds.length > 0) {
            //     var minChildStart = null;
            //     var maxChildEnd = null;
        
            //     childIds.forEach(function(cid) {
            //         var c = gantt.getTask(cid);
            //         if (!minChildStart || c.start_date < minChildStart) minChildStart = c.start_date;
            //         var cEnd = c.end_date || gantt.calculateEndDate(c.start_date, c.duration);
            //         if (!maxChildEnd || cEnd > maxChildEnd) maxChildEnd = cEnd;
            //     });
        
            //     // Detect invalid shrink: parent starts after earliest child OR ends before latest child
            //     var invalid =
            //         (minChildStart && task.start_date > minChildStart) ||
            //         (maxChildEnd   && task.end_date   < maxChildEnd);
        
            //     if (invalid) {
            //         // Toast + revert visually to span children; DO NOT save to backend
            //         if (window.singleToast) {
            //             window.singleToast("Parent cannot be shorter than its child tasks.");
            //         } else if (gantt.message) {
            //             gantt.message({ type: "warning", text: "Parent cannot be shorter than its child tasks.", expire: 1500 });
            //         }
        
            //         // Snap parent back to fully cover children
            //         if (minChildStart) task.start_date = new Date(minChildStart);
            //         if (maxChildEnd)   task.end_date   = new Date(maxChildEnd);
            //         task.duration = gantt.calculateDuration(task.start_date, task.end_date);
        
            //         gantt.refreshTask(id);
            //         // IMPORTANT: skip enqueueing save for this task
            //         return true; // exit handler early
            //     }
            // }
        
            if (isMilestoneTask(task)) {
                normalizeMilestoneTask(task);
                gantt.refreshTask(id);
            } else if (isSprintTask(task)) {
                task.color = "#9b59b6";
            } else {
                task.color = getCategoryColorHex(task.category_id);
            }
        
            // If this task has a parent, recalc that parent's span (unchanged behavior)
            if (task.parent) {
                recalcParentDuration(task);
                gantt.refreshTask(task.parent, true);
            }
            recalcMilestonesDrivenByTask(id);
            if (isMilestoneTask(task)) {
                recalcMilestoneFromDriversById(id);
            }
        
            // Queue save to backend - include all fields with time precision formatting
            var sprintIdToSave = task.sprint_id;
            // Also check if we have it stored in a temporary property (set during lightbox save)
            if (sprintIdToSave === undefined || sprintIdToSave === null) {
                sprintIdToSave = 0;
            }
            sprintIdToSave = parseInt(sprintIdToSave, 10) || 0;
            
            
            tasksToSave[id] = {
                id: id,
                text: task.text,
                start_date: gantt.date.date_to_str(gantt.config.date_format)(task.start_date),
                end_date:   gantt.date.date_to_str(gantt.config.date_format)(task.end_date),
                priority: task.priority,
                owner_id: task.owner_id || 0,
                category_id: task.category_id || 0,
                task_type: task.task_type || 'task',
                color: task.color || null,
                child_tasks: task.child_tasks || [],
                is_milestone: hasMilestoneFlag(task.is_milestone) ? 1 : 0,
                // progress: task.progress || 0,
                sprint_id: sprintIdToSave
            };
            
            // Debounce: wait for auto-scheduling to complete before saving
            clearTimeout(saveTimeout);
            saveTimeout = setTimeout(function() {
                saveQueuedTasks();
            }, 500);
        });
        
        // Track tasks that were successfully created (not just saved attempt)
        var successfullyCreatedTaskIds = {};
        
        // Handle lightbox close (any way it closes)
        gantt.attachEvent("onAfterLightbox", function(closedTaskId) {
            
            // Skip if we're in the middle of starting the inline sprint flow
            // (hideLightbox triggers this before we create the sprint task)
            if (window.__inlineSprintFlowStarting) {
                return true;
            }
            
            if (window.__inlineSprintFlow && window.__inlineSprintFlow.sprintTempId) {
                // Only finalize if the sprint task was actually created
                finalizeInlineSprintFlow(closedTaskId);
            } else if (closedTaskId) {
                // Check if this is a temporary task that wasn't successfully created
                var isNewTask = isTemporaryTaskId(closedTaskId);
                var wasSuccessfullyCreated = successfullyCreatedTaskIds[closedTaskId];
                
                if (isNewTask && !wasSuccessfullyCreated && gantt.isTaskExists(closedTaskId)) {
                    // Use setTimeout to avoid issues with Gantt's internal state
                    setTimeout(function() {
                        if (gantt.isTaskExists(closedTaskId)) {
                            gantt.deleteTask(closedTaskId);
                        }
                    }, 50);
                }
                
                // Clean up tracking
                delete successfullyCreatedTaskIds[closedTaskId];
            }
            return true;
        });

        // Handle cancel button specifically
        gantt.attachEvent("onLightboxCancel", function(taskId) {
            
            // Skip if we're in the middle of starting the inline sprint flow
            if (window.__inlineSprintFlowStarting) {
                return true;
            }
            
            if (window.__inlineSprintFlow && window.__inlineSprintFlow.sprintTempId) {
                // Only finalize if the sprint task was actually created
                setTimeout(function() {
                    finalizeInlineSprintFlow(taskId);
                }, 10);
            }
            // Note: Unsaved task cleanup is handled by onAfterLightbox
            return true;
        });
        
        // Helper function to check if task ID is temporary (new/unsaved)
        function isTemporaryTaskId(taskId) {
            if (!taskId) return false;
            var idStr = String(taskId);
            // DHTMLX Gantt uses $ prefix for temporary tasks, or negative numbers
            return idStr.indexOf('$') === 0 || 
                   (typeof taskId === 'number' && taskId < 0) ||
                   idStr.startsWith('new_');
        }
        

        
        // Save all queued tasks at once
        function saveQueuedTasks() {
            if (Object.keys(tasksToSave).length === 0) return;
            
            
            // Collect all save promises
            var savePromises = [];
            
            // Save each task
            for (var taskId in tasksToSave) {
                var taskData = tasksToSave[taskId];
                
                var savePromise = fetch(window.ganttUrls.update, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                    },
                    body: JSON.stringify(taskData)
            })
            .then(response => response.json())
            .then(data => {
                if (data.result !== 'ok') {
                    console.error('Failed to save task:', data.message);
                        return false;
                }
                    return true;
            })
            .catch(error => {
                console.error('Error saving task:', error);
                    return false;
                });
                
                savePromises.push(savePromise);
            }
            
            // Clear the queue
            tasksToSave = {};
            
            // ✅ After all saves complete, refresh the chart to show updated colors
            Promise.all(savePromises).then(function(results) {
                var allSuccessful = results.every(function(r) { return r === true; });
                
                // DON'T auto-refresh if inline sprint flow is active
                // (refreshing would destroy the temporary sprint task)
                if (window.__inlineSprintFlow) {
                    updateWorkloadPanel(gantt.getTaskByTime(), []);
                    return;
                }
                
                // DON'T auto-refresh if lightbox is open (would reset user's changes)
                var lightboxOpen = document.querySelector('.gantt_cal_light');
                if (lightboxOpen) {
                    updateWorkloadPanel(gantt.getTaskByTime(), []);
                    return;
                }
                
                if (allSuccessful) {
                    // Small delay to ensure backend has processed everything
                    setTimeout(function() {
                        reloadGanttDataFromServer();
                    }, 300);
                }
                
                updateWorkloadPanel(gantt.getTaskByTime(), []);
            });
        }
        
        // Handle task deletion
        gantt.attachEvent("onBeforeTaskDelete", function(id, task) {
            
            // If this is a sprint being deleted, release all child tasks first
            var isSprintTask = task && (task.task_type === 'sprint' || task.type === 'project');
            var childTaskIds = [];
            var childTasksData = []; // Store full task data to restore if needed
            
            if (isSprintTask) {
                // Get all children of this sprint BEFORE any deletion happens
                var children = gantt.getChildren(id);
                
                // First, collect all child data
                children.forEach(function(childId) {
                    if (gantt.isTaskExists(childId)) {
                        var childTask = gantt.getTask(childId);
                        childTaskIds.push(childId);
                        // Store full task data in case we need to restore
                        childTasksData.push({
                            id: childId,
                            text: childTask.text,
                            start_date: new Date(childTask.start_date),
                            end_date: new Date(childTask.end_date),
                            duration: childTask.duration,
                            // progress: childTask.progress || 0,
                            priority: childTask.priority,
                            owner_id: childTask.owner_id,
                            category_id: childTask.category_id,
                            task_type: childTask.task_type,
                            color: childTask.color,
                            assignee: childTask.assignee,
                            is_milestone: hasMilestoneFlag(childTask.is_milestone)
                        });
                    }
                });
                
                // Now update each child to have parent = 0 using silent mode
                // This prevents DHTMLX from deleting them with the parent
                gantt.batchUpdate(function() {
                    children.forEach(function(childId) {
                        if (gantt.isTaskExists(childId)) {
                            var childTask = gantt.getTask(childId);
                            childTask.parent = 0;
                            childTask.sprint_id = 0;
                            gantt.updateTask(childId);
                        }
                    });
                });
                
                // Store for after-delete restoration
                window.__releasedChildTasks = {
                    sprintId: id,
                    tasks: childTasksData,
                    taskIds: childTaskIds
                };
            }
            
            // Send delete request to server
            fetch(window.ganttUrls.remove, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    id: id
                })
            })
            .then(response => response.json())
            .then(data => {
                if (data.result !== 'ok') {
                    console.error('Failed to delete task:', data.message);
                } else {
                    // Update the released child tasks on the server
                    if (childTaskIds.length > 0) {
                        childTaskIds.forEach(function(childId) {
                            if (gantt.isTaskExists(childId)) {
                                var childTask = gantt.getTask(childId);
                                var formattedStartDate = gantt.date.date_to_str(gantt.config.date_format)(childTask.start_date);
                                var formattedEndDate = gantt.date.date_to_str(gantt.config.date_format)(childTask.end_date);
                                
                                fetch(window.ganttUrls.update, {
                                    method: 'POST',
                                    headers: { 'Content-Type': 'application/json' },
                                    body: JSON.stringify({
                                        id: childId,
                                        text: childTask.text,
                                        start_date: formattedStartDate,
                                        end_date: formattedEndDate,
                                        priority: childTask.priority || 'medium',
                                        owner_id: childTask.owner_id || 0,
                                        category_id: childTask.category_id || 0,
                                        task_type: childTask.task_type || 'task',
                                        color: childTask.color || null,
                                        child_tasks: [],
                                        is_milestone: hasMilestoneFlag(childTask.is_milestone) ? 1 : 0,
                                        // progress: childTask.progress || 0,
                                        sprint_id: 0  // Clear the sprint assignment
                                    })
                                })
                                .then(function(r) { return r.json(); })
                                .then(function(d) {
                                });
                            }
                        });
                    }
                    
                    // Update workload after successful deletion
                    setTimeout(function() {
                        updateWorkloadPanel(gantt.getTaskByTime(), []);
                    }, 100);
                }
            })
            .catch(error => {
                console.error('Error deleting task:', error);
            });
            
            // Return true to allow the deletion in the UI
            return true;
        });
        
        // Handle after task deletion - restore child tasks if they were removed
        gantt.attachEvent("onAfterTaskDelete", function(id, task) {
            if (task && task.parent) {
                recalcParentDuration(task);
            }
            recalcAllDrivenMilestones();
            
            // Check if we have released child tasks to restore
            if (window.__releasedChildTasks && window.__releasedChildTasks.sprintId === id) {
                var releasedData = window.__releasedChildTasks;
                
                // Check each child task - if it no longer exists, re-add it
                releasedData.tasks.forEach(function(taskData) {
                    if (!gantt.isTaskExists(taskData.id)) {
                        
                        // Re-add the task with parent = 0
                        gantt.addTask({
                            id: taskData.id,
                            text: taskData.text,
                            start_date: taskData.start_date,
                            end_date: taskData.end_date,
                            duration: taskData.duration,
                            // progress: taskData.progress,
                            priority: taskData.priority,
                            owner_id: taskData.owner_id,
                            category_id: taskData.category_id,
                            task_type: taskData.task_type,
                            color: taskData.color,
                            assignee: taskData.assignee,
                            is_milestone: hasMilestoneFlag(taskData.is_milestone),
                            sprint_id: 0,
                            parent: 0,
                            type: 'task'
                        });
                    } else {
                        // Task still exists, just make sure it's updated
                        var existingTask = gantt.getTask(taskData.id);
                        existingTask.parent = 0;
                        existingTask.sprint_id = 0;
                        gantt.updateTask(taskData.id);
                    }
                });
                
                // Clear the stored data
                window.__releasedChildTasks = null;
                
                // Refresh to show the restored tasks
                gantt.render();
            }
        });
        
        // Prevent infinite loops
        var isProcessingLink = false;
        
        // Handle dependency creation when user draws arrows in Gantt
        gantt.attachEvent("onAfterLinkAdd", function(id, link) {
            
            // Prevent infinite loop
            if (isProcessingLink) {
                return;
            }
            isProcessingLink = true;
            if (link && link.target) {
                recalcMilestoneFromDriversById(link.target);
            }
            
            // Send dependency to server using fetch API
            fetch(window.ganttUrls.createLink, {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({
                    source: link.source,
                    target: link.target,
                    type: link.type
                })
            })
            .then(response => {
                return response.text(); // Get as text first to see what we're getting
            })
            .then(text => {
                try {
                    const data = JSON.parse(text);
                    if (data.result !== 'ok') {
                        console.error('Failed to create dependency:', data.message);
                        // ⚠️ FIX: Remove link WITHOUT triggering events to prevent infinite loop
                        gantt.silent(function() {
                            gantt.deleteLink(id);
                        });
                        isProcessingLink = false; // Reset flag
                        return;
                    }
                    // ✅ SUCCESS: Reload fresh data from server to reflect changes
                    reloadGanttDataFromServer();
                    isProcessingLink = false; // Reset flag
                } catch (parseError) {
                    console.error('JSON parse error:', parseError);
                    console.error('Response was not valid JSON:', text);
                    // Remove the link WITHOUT triggering events
                    gantt.silent(function() {
                        gantt.deleteLink(id);
                    });
                    isProcessingLink = false; // Reset flag
                }
            })
            .catch(error => {
                console.error('Error creating dependency:', error);
                // Remove the link WITHOUT triggering events
                gantt.silent(function() {
                    gantt.deleteLink(id);
                });
                isProcessingLink = false; // Reset flag
            });
        });

        // Handle dependency removal when user deletes arrows in Gantt  
        gantt.attachEvent("onAfterLinkDelete", function(id, link) {
            
            // Prevent processing during link creation cleanup
            if (isProcessingLink) {
                return;
            }
            if (link && link.target) {
                recalcMilestoneFromDriversById(link.target);
            }
            
            
            // Use the actual database ID from the link object, not the DHTMLX internal ID
            var databaseId = link.id || id;
            
            // Ensure we have a valid integer ID for the database
            var linkIdForServer = parseInt(databaseId, 10);
            
            // Check if this looks like a DHTMLX internal ID (very large number)
            if (isNaN(linkIdForServer) || linkIdForServer <= 0) {
                return; // Don't send request for internal IDs or invalid IDs
            }
            
            
            // Send removal request to server using fetch API
            fetch(window.ganttUrls.removeLink, {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({
                    id: linkIdForServer,
                    source: link.source,
                    target: link.target
                })
            })
            .then(response => {
                return response.text(); // Get as text first to handle both JSON and HTML responses
            })
            .then(text => {
                try {
                    const data = JSON.parse(text);
                    if (data.result === 'ok') {
                        
                        // ⚠️ FORCE REMOVAL: Sometimes DHTMLX doesn't remove the visual arrow properly
                        // So we need to force remove it and refresh the chart
                        
                        // Try to remove the link from DHTMLX if it still exists
                        if (gantt.isLinkExists(linkIdForServer)) {
                            gantt.deleteLink(linkIdForServer);
                        }
                        
                        // ✅ DYNAMIC SOLUTION: Reload fresh data from server
                        reloadGanttDataFromServer();
                        
                        return; // Exit early
                    } else {
                        console.error('Failed to remove dependency:', data.message);
                        // ⚠️ FIX: Don't restore link - let the UI removal stand
                        // The link probably didn't exist in database anyway
                        return;
                    }
                } catch (parseError) {
                    console.error('JSON parse error:', parseError);
                    console.error('Response was not valid JSON:', text);
                    
                    // ⚠️ FIX: Don't restore link on parse errors either  
                    // Most parse errors happen because the link wasn't in the database
                    return; // Exit early, don't refresh
                }
            })
            .catch(error => {
                console.error('Error removing dependency:', error);
                // ⚠️ FIX: Don't restore on network errors either
            });
        });
        
        
    } else {
        console.warn('No ganttUrls found, data processor not initialized');
    }
    
    // Note: recalcParentDuration and recalcAllParentDurations moved to global scope

/**
 * ✅ DYNAMIC DATA RELOAD FUNCTION - FAST JSON ENDPOINT
 * Reloads fresh data from server to ensure chart is always in sync (NO PAGE RELOAD!)
 */
function reloadGanttDataFromServer() {
    
    // ✅ Save current zoom level, column width, and scroll position before reload
    var savedZoomLevel = currentZoomLevel;
    var savedMinColumnWidth = gantt.config.min_column_width;
    var savedScrollState = gantt.getScrollState();
    
    
    // ✅ Use dedicated JSON endpoint URL from data attribute
    var dataUrl = window.ganttUrls && window.ganttUrls.getData;
    
    if (!dataUrl) {
        console.error('❌ No getData URL configured!');
        fallbackRefresh();
        return;
    }
    
    
    // Make FAST JSON request (no HTML parsing needed!)
    fetch(dataUrl, {
        method: 'GET',
        headers: {
            'Accept': 'application/json',
            'Cache-Control': 'no-cache'
        }
    })
    .then(response => {
        if (!response.ok) {
            throw new Error('HTTP ' + response.status + ': ' + response.statusText);
        }
        return response.json();
    })
    .then(freshTaskData => {
        
        // Update cached data
        window.taskData = freshTaskData;
        
        // Clear and reload chart with fresh data
        gantt.clearAll();
        loadGanttData(freshTaskData);
        
        // ✅ Restore zoom level and column width after reload
        if (typeof savedZoomLevel === 'number' && savedZoomLevel >= 0 && zoomLevels[savedZoomLevel]) {
            gantt.config.scales = zoomLevels[savedZoomLevel].scales;
            currentZoomLevel = savedZoomLevel;
        }
        
        // ✅ Restore min_column_width (critical for Month view)
        if (savedMinColumnWidth) {
            gantt.config.min_column_width = savedMinColumnWidth;
        }
        
        gantt.render(); // Re-render with all saved settings
        
        // ✅ Restore scroll position after a short delay
        setTimeout(function() {
            if (savedScrollState) {
                gantt.scrollTo(savedScrollState.x, savedScrollState.y);
            }
        }, 100);
        
    })
    .catch(error => {
        console.error('❌ Fast JSON reload failed:', error);
        console.warn('⚠️ Falling back to slow full page reload...');
        fallbackRefresh();
    });
}

/**
 * Fallback refresh method when server reload fails
 */
function fallbackRefresh() {
    console.warn('⚠️ reloadGanttDataFromServer() FAILED - Using fallback: full page reload');
    console.warn('📌 View mode will be restored from localStorage after reload');
    // As last resort, reload the entire page to get fresh data
    // (View mode is saved in localStorage so it will be restored)
    window.location.reload();
    }
    
    // Toolbar event handlers
    var addTaskButtons = document.querySelectorAll('[data-dhtmlx-add-task]');
    if (addTaskButtons.length) {
        addTaskButtons.forEach(function(button) {
            button.addEventListener('click', function(e) {
                e.preventDefault();
                gantt.createTask();
            });
        });
    }
    
    // var zoomInBtn = document.getElementById('dhtmlx-zoom-in');
    // if (zoomInBtn) {
    //     zoomInBtn.addEventListener('click', function() {
    //         if (gantt.ext && gantt.ext.zoom) {
    //             gantt.ext.zoom.zoomIn();
    //         }
    //     });
    // }
    
    // var zoomOutBtn = document.getElementById('dhtmlx-zoom-out');
    // if (zoomOutBtn) {
    //     zoomOutBtn.addEventListener('click', function() {
    //         if (gantt.ext && gantt.ext.zoom) {
    //             gantt.ext.zoom.zoomOut();
    //         }
    //     });
    // }
    
    // var fitBtn = document.getElementById('dhtmlx-fit');
    // if (fitBtn) {
    //     fitBtn.addEventListener('click', function() {
    //         if (gantt.ext && gantt.ext.zoom) {
    //             gantt.ext.zoom.setLevel("month");
    //         }
    //     });
    // }

    var todayBtn = document.getElementById('dhtmlx-today');
    if (todayBtn) {
        todayBtn.addEventListener('click', function(e) {
            e.preventDefault();
            jumpToToday();
        });
    }


    // Enhanced zoom handlers
    var zoomInBtn = document.getElementById('dhtmlx-zoom-in');
    if (zoomInBtn) {
        zoomInBtn.addEventListener('click', function() {
        smartZoom('in');
        });
    }
    
    var zoomOutBtn = document.getElementById('dhtmlx-zoom-out');
    if (zoomOutBtn) {
        zoomOutBtn.addEventListener('click', function() {
            smartZoom('out');
        });
    }

    // ✅ Group by dropdown handler
    var groupByDropdown = document.getElementById('dhtmlx-group-by');
    if (groupByDropdown) {
        groupByDropdown.addEventListener('change', function() {
            var mode = this.value;
            
            // ✅ ALWAYS clear grouping first before applying new one
            // This ensures originalTasks is properly restored
            if (originalTasks) {
                clearGrouping();
            }
            
            if (mode === 'none') {
                // Already cleared above, just keep it cleared
            } else if (mode === 'assignee') {
                groupByAssignee();
            } else if (mode === 'group') {
                groupByUserGroup();
            } else if (mode === 'sprint') {
                groupBySprint();
            }
        });
    }
    
    // ===== KB_DarkMode_Styling: Dark mode toggle button handler =====
    var darkModeToggleBtn = document.getElementById('dhtmlx-dark-mode-toggle');
    if (darkModeToggleBtn) {
        // Restore saved dark mode preference
        var savedDarkMode = localStorage.getItem('ganttDarkMode');
        if (savedDarkMode === 'true') {
            document.body.classList.add('gantt-dark-mode');
            darkModeToggleBtn.querySelector('i').className = 'fa fa-sun-o';
        }
        
        darkModeToggleBtn.addEventListener('click', function() {
            var icon = this.querySelector('i');
            
            if (document.body.classList.contains('gantt-dark-mode')) {
                // Switch to light mode
                document.body.classList.remove('gantt-dark-mode');
                icon.className = 'fa fa-moon-o';
                localStorage.setItem('ganttDarkMode', 'false');
            } else {
                // Switch to dark mode
                document.body.classList.add('gantt-dark-mode');
                icon.className = 'fa fa-sun-o';
                localStorage.setItem('ganttDarkMode', 'true');
            }
            
            // Re-render gantt to apply styles
            gantt.render();
            
            // ✅ Fix arrows after dark mode toggle
            setTimeout(fixArrowHeads, 200);
        });
    }
    
    // ✅ Expand/Collapse toggle button
    var expandToggleBtn = document.getElementById('dhtmlx-expand-toggle');
    if (expandToggleBtn) {
        function setExpandToggleButtonState(buttonEl, state) {
            var iconEl = buttonEl.querySelector('i');
            if (!iconEl) {
                return;
            }

            if (state === 'expanded') {
                buttonEl.setAttribute('data-state', 'expanded');
                buttonEl.setAttribute('title', 'Collapse All');
                iconEl.className = 'fa fa-compress';
            } else {
                buttonEl.setAttribute('data-state', 'collapsed');
                buttonEl.setAttribute('title', 'Expand All');
                iconEl.className = 'fa fa-expand';
            }
        }

        function syncExpandToggleButtonState() {
            var hasParentTasks = false;
            var allParentsOpen = true;

            gantt.eachTask(function(task) {
                if (!gantt.hasChild(task.id)) {
                    return;
                }

                hasParentTasks = true;
                var isOpen = (task.$open === true);
                if (typeof task.$open !== 'boolean') {
                    isOpen = (task.open !== false);
                }
                if (!isOpen) {
                    allParentsOpen = false;
                }
            });

            setExpandToggleButtonState(
                expandToggleBtn,
                (hasParentTasks && allParentsOpen) ? 'expanded' : 'collapsed'
            );
        }

        // Set correct icon/title after initial data parse.
        syncExpandToggleButtonState();

        // Keep icon/title aligned with current tree state.
        gantt.attachEvent("onTaskOpened", syncExpandToggleButtonState);
        gantt.attachEvent("onTaskClosed", syncExpandToggleButtonState);
        gantt.attachEvent("onDataRender", syncExpandToggleButtonState);

        expandToggleBtn.addEventListener('click', function() {
            var currentState = this.getAttribute('data-state');
            
            if (currentState === 'collapsed') {
                // Expand all tasks
                gantt.eachTask(function(task) {
                    task.$open = true;
                });
                gantt.render();
                
                // Update button to show "Collapse All"
                setExpandToggleButtonState(this, 'expanded');
                
            } else {
                // Collapse all tasks
                gantt.eachTask(function(task) {
                    task.$open = false;
                });
                gantt.render();
                
                // Update button to show "Expand All"
                setExpandToggleButtonState(this, 'collapsed');
                
            }
        });
    }
    
    // View mode buttons - add delay to ensure DOM is ready
    setTimeout(function() {
        const viewButtons = document.querySelectorAll('.btn-dhtmlx-view');
        
        viewButtons.forEach(function(btn) {
            btn.addEventListener('click', function(e) {
                e.preventDefault();
                const view = this.getAttribute('data-view');
                
                // Remove active class from all buttons
                document.querySelectorAll('.btn-dhtmlx-view').forEach(function(b) {
                    b.classList.remove('active');
                });
                // Add active class to clicked button
                this.classList.add('active');
                
                // Change view mode
                changeViewMode(view);
            });
        });
        
        // ✅ Restore saved view mode from localStorage (survives page reloads)
        // But only if zoom level is NOT saved (zoom buttons take precedence)
        var savedZoomFromStorage = localStorage.getItem('ganttZoomLevel');
        var savedViewMode = localStorage.getItem('ganttViewMode');
        
        if (!savedZoomFromStorage && savedViewMode) {
            changeViewMode(savedViewMode);
            // Mark the correct button as active
            viewButtons.forEach(function(btn) {
                if (btn.getAttribute('data-view') === savedViewMode) {
                    btn.classList.add('active');
                } else {
                    btn.classList.remove('active');
                }
            });
        } else if (savedZoomFromStorage) {
        }

        focusTodayOnInitialLoad();
    }, 100);
    
    // Statistics removed - no longer displayed

    // Toggle resource/workload view button handler
    var toggleResourcesBtn = document.getElementById('dhtmlx-toggle-resources');
    if (toggleResourcesBtn) {
        // Use a single assigned click handler so repeated init calls don't stack listeners.
        toggleResourcesBtn.onclick = function(e) {
            if (e) {
                e.preventDefault();
            }
            var workloadPanel = document.getElementById('workload-panel');
            
            if (workloadPanel) {
                var isCurrentlyHidden = workloadPanel.classList.contains('hidden');

                if (isCurrentlyHidden) {
                    workloadPanel.classList.remove('hidden');
                    this.classList.add('active');
                    this.setAttribute('aria-pressed', 'true');
                    this.setAttribute('aria-expanded', 'true');
                } else {
                    workloadPanel.classList.add('hidden');
                    this.classList.remove('active');
                    this.setAttribute('aria-pressed', 'false');
                    this.setAttribute('aria-expanded', 'false');
                }
            } else {
                this.classList.remove('active');
                this.setAttribute('aria-pressed', 'false');
                this.setAttribute('aria-expanded', 'false');
            }

            return false;
        };

        // Sync button state on init.
        var initialPanel = document.getElementById('workload-panel');
        var isVisibleInitially = !!(initialPanel && !initialPanel.classList.contains('hidden'));
        toggleResourcesBtn.classList.toggle('active', isVisibleInitially);
        toggleResourcesBtn.setAttribute('aria-pressed', isVisibleInitially ? 'true' : 'false');
        toggleResourcesBtn.setAttribute('aria-expanded', isVisibleInitially ? 'true' : 'false');
    }

    // ✅ Settings Dropdown Handler with localStorage persistence
    var settingsBtn = document.getElementById('dhtmlx-settings-btn');
    var settingsMenu = document.getElementById('dhtmlx-settings-menu');
    
    if (settingsBtn && settingsMenu) {
        // Toggle dropdown visibility
        settingsBtn.addEventListener('click', function(e) {
            e.stopPropagation();
            settingsMenu.classList.toggle('is-open');
        });
        
        // Close dropdown when clicking outside
        document.addEventListener('click', function(e) {
            if (!settingsBtn.contains(e.target) && !settingsMenu.contains(e.target)) {
                settingsMenu.classList.remove('is-open');
            }
        });
        
        // Initialize settings from localStorage
        var moveDepsToggle = document.getElementById('move-dependencies-toggle');
        var showBusynessToggle = document.getElementById('show-busyness-toggle');
        var includeUnassignedToggle = document.getElementById('include-unassigned-toggle');
        var workloadEffortToggle = document.getElementById('workload-effort-toggle');
        
        // Load saved states from localStorage (defaults: move=false, busyness=true, include-unassigned=true)
        var savedMoveDeps = localStorage.getItem('ganttMoveDependencies');
        var savedBusyness = localStorage.getItem('ganttShowBusyness');
        var savedIncludeUnassigned = localStorage.getItem('ganttIncludeUnassigned');
        var savedWorkloadMetricMode = normalizeWorkloadMetricMode(localStorage.getItem('ganttWorkloadMetricMode'));
        window.workloadMetricMode = savedWorkloadMetricMode;
        updateWorkloadLegendThresholdLabels();
        
        if (moveDepsToggle) {
            moveDepsToggle.checked = savedMoveDeps === 'true';
            gantt.config.auto_scheduling = moveDepsToggle.checked;
            gantt.config.auto_scheduling_strict = moveDepsToggle.checked;
            gantt.config.auto_scheduling_compatibility = moveDepsToggle.checked;
        }
        
        // Progress visibility is locked OFF.
        enforceProgressAlwaysOff();
        
        if (showBusynessToggle) {
            showBusynessToggle.checked = savedBusyness !== 'false'; // Default true
            var ganttContainer = document.getElementById('dhtmlx-gantt-chart');
            if (ganttContainer) {
                if (showBusynessToggle.checked) {
                    ganttContainer.classList.remove('hide-busyness-borders');
                } else {
                    ganttContainer.classList.add('hide-busyness-borders');
                }
            }
        }

        if (includeUnassignedToggle) {
            includeUnassignedToggle.checked = savedIncludeUnassigned !== 'false'; // Default true
            gantt.refreshData();
            gantt.render();
            updateWorkloadPanel(gantt.getTaskByTime(), []);
        }

        if (workloadEffortToggle) {
            workloadEffortToggle.checked = savedWorkloadMetricMode === 'effort';
        }
        
        // Handle Move Dependencies toggle
        if (moveDepsToggle) {
            moveDepsToggle.addEventListener('change', function() {
                gantt.config.auto_scheduling = this.checked;
                gantt.config.auto_scheduling_strict = this.checked;
                gantt.config.auto_scheduling_compatibility = this.checked;
                localStorage.setItem('ganttMoveDependencies', this.checked);
            });
        }
        
        // Handle Show Busyness toggle
        if (showBusynessToggle) {
            showBusynessToggle.addEventListener('change', function() {
                var ganttContainer = document.getElementById('dhtmlx-gantt-chart');
                if (ganttContainer) {
                    if (this.checked) {
                        ganttContainer.classList.remove('hide-busyness-borders');
                    } else {
                        ganttContainer.classList.add('hide-busyness-borders');
                    }
                    localStorage.setItem('ganttShowBusyness', this.checked);
                    gantt.render();
                }
            });
        }

        // Handle Count Unassigned toggle
        if (includeUnassignedToggle) {
            includeUnassignedToggle.addEventListener('change', function() {
                localStorage.setItem('ganttIncludeUnassigned', this.checked);
                gantt.refreshData();
                gantt.render();
                updateWorkloadPanel(gantt.getTaskByTime(), []);
            });
        }

        if (workloadEffortToggle) {
            workloadEffortToggle.addEventListener('change', function() {
                var nextMode = this.checked ? 'effort' : 'count';
                window.workloadMetricMode = normalizeWorkloadMetricMode(nextMode);
                localStorage.setItem('ganttWorkloadMetricMode', window.workloadMetricMode);
                updateWorkloadLegendThresholdLabels();
                updateWorkloadPanel(gantt.getTaskByTime(), []);
                gantt.render();
            });
        }
    }

}

// ===== KB_Zoom_And_Views: Day/Week/Month view mode =====
function changeViewMode(mode) {
    // Save view mode to localStorage so it survives page reloads
    localStorage.setItem('ganttViewMode', mode);
    
    // ✅ Clear zoom level from localStorage (view mode buttons override zoom buttons)
    localStorage.removeItem('ganttZoomLevel');
    currentZoomLevel = 1; // Reset to default
    
    // Use NEW scale configuration format
    switch(mode) {
        case 'Day':
            gantt.config.scales = [
                {unit: "day", step: 1, format: "%d %M"},
                {unit: "hour", step: 6, format: "%H:%i"}
            ];
            gantt.config.min_column_width = 250; // ✅ Shows ~2 days
            break;
        case 'Week':
            gantt.config.scales = [
                {unit: "week", step: 1, format: "Week #%W"},
                {unit: "day", step: 1, format: "%d %M"}
            ];
            gantt.config.min_column_width = 100; // ✅ Shows ~2 weeks
            break;
        case 'Month':
            gantt.config.scales = [
                {unit: "month", step: 1, format: "%F %Y"},
                {unit: "day", step: 1, format: "%d"}
            ];
            gantt.config.min_column_width = 25; // ✅ Shows ~2 months (less crowded dates)
            break;
    }
    gantt.render();
}



//new
var originalTasks = null; // Store original task data

// ===== KB_Grouping_Assignee: Group tasks by assignee =====
function groupByAssignee() {
    
    // Store original tasks if not already stored
    if (!originalTasks) {
        originalTasks = gantt.serialize();
    }
    
    // Get all tasks
    var tasks = gantt.getTaskByTime();
    var groups = {};
    var groupedData = [];
    var i18n = getGanttI18n();
    var groupIdCounter = gantt.uid();
    
    // Group tasks by assignee
    tasks.forEach(function(task) {
        var assignee = task.assignee || i18n.unassigned || '';
        if (!groups[assignee]) {
            groups[assignee] = {
                id: groupIdCounter++,
                text: assignee,
                start_date: task.start_date,
                duration: 0,
                progress: 0,
                type: 'project', // Make it a project/group
                open: true,
                assignee: assignee,
                tasks: []
            };
        }
        groups[assignee].tasks.push(task);
    });
    
    // Build grouped structure
    for (var assignee in groups) {
        var group = groups[assignee];
        var minDate = null;
        var maxDate = null;
        var totalProgress = 0;
        
        // Calculate group properties
        group.tasks.forEach(function(task) {
            if (!minDate || task.start_date < minDate) {
                minDate = task.start_date;
            }
            var taskEnd = task.end_date || gantt.calculateEndDate(task.start_date, task.duration);
            if (!maxDate || taskEnd > maxDate) {
                maxDate = taskEnd;
            }
            totalProgress += task.progress;
        });
        
        group.start_date = minDate;
        group.end_date = maxDate;
        group.duration = gantt.calculateDuration(minDate, maxDate);
        group.progress = totalProgress / group.tasks.length;
        
        // Add group
        groupedData.push({
            id: group.id,
            text: group.text + ' (' + group.tasks.length + ' tasks)',
            start_date: gantt.date.date_to_str(gantt.config.date_format)(group.start_date),
            duration: group.duration,
            progress: group.progress,
            type: 'project',
            open: true,
            parent: 0  // ✅ Explicitly set parent to 0 to avoid cycles
        });
        
        // Add tasks under group
        group.tasks.forEach(function(task) {
            groupedData.push({
                id: task.id,
                text: task.text,
                start_date: gantt.date.date_to_str(gantt.config.date_format)(task.start_date),
                end_date: gantt.date.date_to_str(gantt.config.date_format)(task.end_date || gantt.calculateEndDate(task.start_date, task.duration)),
                duration: task.duration,
                progress: task.progress,
                priority: task.priority,
                color: task.color,
                parent: group.id, // Set parent to group
                owner_id: task.owner_id || 0,
                assignee: task.assignee,
                task_type: task.task_type,
                type: task.type,
                sprint_id: task.sprint_id || 0,
                is_milestone: hasMilestoneFlag(task.is_milestone)
            });
        });
    }
    
    // Clear and reload with grouped data
    gantt.clearAll();
    gantt.parse({data: groupedData, links: []});
    
}

// ===== KB_Grouping_Category: Group tasks by category (user group) =====
function groupByUserGroup() {
    // Store original tasks if not already stored
    if (!originalTasks) {
        originalTasks = gantt.serialize();
    }
    
    // Get all tasks
    var tasks = gantt.getTaskByTime();
    var groups = {};
    var groupedData = [];
    var groupIdCounter = gantt.uid();
    
    // Group tasks by user group
    tasks.forEach(function(task) {
        var userGroup = task.group || 'Ungrouped';
        if (!groups[userGroup]) {
            groups[userGroup] = {
                id: groupIdCounter++,
                text: userGroup,
                start_date: task.start_date,
                duration: 0,
                progress: 0,
                type: 'project', // Make it a project/group
                open: true,
                group: userGroup,
                tasks: []
            };
        }
        groups[userGroup].tasks.push(task);
    });
    
    // Build grouped structure (same logic as groupByAssignee)
    for (var userGroup in groups) {
        var group = groups[userGroup];
        var minDate = null;
        var maxDate = null;
        var totalProgress = 0;
        
        // Calculate group properties
        group.tasks.forEach(function(task) {
            if (!minDate || task.start_date < minDate) {
                minDate = task.start_date;
            }
            var taskEnd = task.end_date || gantt.calculateEndDate(task.start_date, task.duration);
            if (!maxDate || taskEnd > maxDate) {
                maxDate = taskEnd;
            }
            totalProgress += task.progress;
        });
        
        group.start_date = minDate;
        group.end_date = maxDate;
        group.duration = gantt.calculateDuration(minDate, maxDate);
        group.progress = totalProgress / group.tasks.length;
        
        // Add group header
        groupedData.push({
            id: group.id,
            text: group.text + ' (' + group.tasks.length + ' tasks)',
            start_date: gantt.date.date_to_str(gantt.config.date_format)(group.start_date),
            duration: group.duration,
            progress: group.progress,
            type: 'project',
            open: true,
            parent: 0  // ✅ Explicitly set parent to 0 to avoid cycles
        });
        
        // Add tasks under group
        group.tasks.forEach(function(task) {
            groupedData.push({
                id: task.id,
                text: task.text,
                start_date: gantt.date.date_to_str(gantt.config.date_format)(task.start_date),
                end_date: gantt.date.date_to_str(gantt.config.date_format)(task.end_date || gantt.calculateEndDate(task.start_date, task.duration)),
                duration: task.duration,
                progress: task.progress,
                priority: task.priority,
                color: task.color,
                parent: group.id, // Set parent to group
                owner_id: task.owner_id || 0,
                assignee: task.assignee,
                group: task.group,
                task_type: task.task_type,
                type: task.type,
                sprint_id: task.sprint_id || 0,
                is_milestone: hasMilestoneFlag(task.is_milestone)
            });
        });
    }
    
    // Clear and reload with grouped data
    gantt.clearAll();
    gantt.parse({data: groupedData, links: []});
    
}

// ===== KB_Grouping_Sprint: Group tasks by sprint =====
function groupBySprint() {
    // Store original tasks if not already stored
    if (!originalTasks) {
        originalTasks = gantt.serialize();
    }
    
    // Get all tasks
    var tasks = gantt.getTaskByTime();
    var sprintTasks = {};  // Map of sprint_id to sprint task
    var childTasksBySprintId = {}; // Map of sprint_id to child tasks
    var orphanTasks = []; // Tasks without a sprint
    var groupedData = [];
    
    // First pass: identify sprint tasks and group children
    tasks.forEach(function(task) {
        // Check if this task IS a sprint
        if (task.task_type === 'sprint') {
            sprintTasks[task.id] = task;
            if (!childTasksBySprintId[task.id]) {
                childTasksBySprintId[task.id] = [];
            }
        }
    });
    
    // Second pass: assign tasks to their sprints
    tasks.forEach(function(task) {
        // Skip sprint tasks themselves
        if (task.task_type === 'sprint') return;
        
        // Check if task belongs to a sprint via sprint_id
        var sprintId = task.sprint_id || 0;
        if (sprintId && sprintTasks[sprintId]) {
            if (!childTasksBySprintId[sprintId]) {
                childTasksBySprintId[sprintId] = [];
            }
            childTasksBySprintId[sprintId].push(task);
        } else if (task.parent && sprintTasks[task.parent]) {
            // Check if parent is a sprint
            if (!childTasksBySprintId[task.parent]) {
                childTasksBySprintId[task.parent] = [];
            }
            childTasksBySprintId[task.parent].push(task);
        } else {
            // Task has no sprint
            orphanTasks.push(task);
        }
    });
    
    // Build grouped structure - add sprints with their children
    for (var sprintId in sprintTasks) {
        var sprint = sprintTasks[sprintId];
        var children = childTasksBySprintId[sprintId] || [];
        
        // Add sprint header
        groupedData.push({
            id: sprint.id,
            text: sprint.text + ' (' + children.length + ' tasks)',
            start_date: gantt.date.date_to_str(gantt.config.date_format)(sprint.start_date),
            end_date: sprint.end_date ? gantt.date.date_to_str(gantt.config.date_format)(sprint.end_date) : null,
            duration: sprint.duration,
            progress: sprint.progress || 0,
            type: 'project',
            open: true,
            parent: 0,
            color: '#9b59b6',
            owner_id: sprint.owner_id || 0,
            assignee: sprint.assignee || getUserLabelById(sprint.owner_id || 0),
            task_type: 'sprint'
        });
        
        // Add child tasks under sprint
        children.forEach(function(task) {
            groupedData.push({
                id: task.id,
                text: task.text,
                start_date: gantt.date.date_to_str(gantt.config.date_format)(task.start_date),
                end_date: task.end_date ? gantt.date.date_to_str(gantt.config.date_format)(task.end_date) : null,
                duration: task.duration,
                progress: task.progress,
                priority: task.priority,
                color: task.color,
                parent: sprint.id,
                owner_id: task.owner_id || 0,
                assignee: task.assignee,
                task_type: task.task_type,
                type: task.type,
                sprint_id: task.sprint_id || 0,
                is_milestone: hasMilestoneFlag(task.is_milestone)
            });
        });
    }
    
    // Add orphan tasks under "No Sprint" group if there are any
    if (orphanTasks.length > 0) {
        var i18n = getGanttI18n();
        var noSprintGroupId = gantt.uid();
        groupedData.push({
            id: noSprintGroupId,
            text: (i18n.no_sprint || '') + ' (' + orphanTasks.length + ' tasks)',
            start_date: gantt.date.date_to_str(gantt.config.date_format)(orphanTasks[0].start_date),
            duration: 1,
            progress: 0,
            type: 'project',
            open: true,
            parent: 0,
            color: '#95a5a6'
        });
        
        orphanTasks.forEach(function(task) {
            groupedData.push({
                id: task.id,
                text: task.text,
                start_date: gantt.date.date_to_str(gantt.config.date_format)(task.start_date),
                end_date: task.end_date ? gantt.date.date_to_str(gantt.config.date_format)(task.end_date) : null,
                duration: task.duration,
                progress: task.progress,
                priority: task.priority,
                color: task.color,
                parent: noSprintGroupId,
                owner_id: task.owner_id || 0,
                assignee: task.assignee,
                task_type: task.task_type,
                type: task.type,
                sprint_id: task.sprint_id || 0,
                is_milestone: hasMilestoneFlag(task.is_milestone)
            });
        });
    }
    
    // Clear and reload with grouped data
    gantt.clearAll();
    gantt.parse({data: groupedData, links: []});
}

function clearGrouping() {
    
    if (originalTasks) {
        gantt.clearAll();
        gantt.parse(originalTasks);
        originalTasks = null;
    }
    
}
// ===== KB_Grouping_Assignee / KB_Grouping_Category / KB_Grouping_Sprint: Initial grouping =====
function applyInitialGrouping() {
    if (typeof gantt === 'undefined' || !gantt.groupBy) return;
  
    var container = document.getElementById('dhtmlx-gantt-chart');
    var mode = (container && container.getAttribute('data-group-by')) || 'none';
  
    if (mode === 'none') {
      gantt.groupBy(false); // clear grouping
    } else if (mode === 'assignee' || mode === 'group' || mode === 'sprint') {
      gantt.groupBy({
        relation_property: mode,  // task.assignee / task.group / task.sprint
        default_group_label: '—'
      });
    }
}

// ===== KB_Utilities: General-purpose helpers (highlight, stats, auto-refresh) =====
window.KanboardGantt = {
    /**
     * Highlight tasks matching a criteria function
     * @param {Function} criteria - function(task) returning true to highlight
     */
    highlightTasks: function(criteria) {
        gantt.eachTask(function(task) {
            var element = gantt.getTaskNode(task.id);
            if (element) {
                if (criteria(task)) {
                    element.classList.add('dhtmlx-highlighted');
                } else {
                    element.classList.remove('dhtmlx-highlighted');
                }
            }
        });
    },
    
    /**
     * Get project statistics (total, completed, in-progress, not-started, overdue)
     * @returns {Object} stats object
     */
    getProjectStats: function() {
        var stats = {
            total: 0,
            completed: 0,
            inProgress: 0,
            notStarted: 0,
            overdue: 0
        };
        
        var now = new Date();
        
        gantt.eachTask(function(task) {
            stats.total++;
            
            if (task.progress >= 1) {
                stats.completed++;
            } else if (task.progress > 0) {
                stats.inProgress++;
            } else {
                stats.notStarted++;
            }
            
            if (task.end_date && new Date(task.end_date) < now && task.progress < 1) {
                stats.overdue++;
            }
        });
        
        return stats;
    },
    
    /**
     * Setup periodic auto-refresh from server
     * @param {number} intervalMinutes - refresh interval in minutes (0 to disable)
     */
    setupAutoRefresh: function(intervalMinutes) {
        if (intervalMinutes > 0) {
            setInterval(function() {
                if (typeof reloadGanttDataFromServer === 'function') {
                    reloadGanttDataFromServer();
                } else {
                    gantt.clearAll();
                    gantt.load(window.location.href);
                }
            }, intervalMinutes * 60000);
        }
    }
};
