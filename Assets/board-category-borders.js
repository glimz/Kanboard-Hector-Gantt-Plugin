(function () {
    'use strict';

    var categoryColorByCategoryId = {};
    var categoryIdByLabel = {};
    var milestoneTaskIdSet = {};

    var BORDER_COLOR_BY_ID = {
        yellow: 'rgb(223, 227, 45)',
        blue: 'rgb(168, 207, 255)',
        green: 'rgb(74, 227, 113)',
        purple: 'rgb(205, 133, 254)',
        red: 'rgb(255, 151, 151)',
        orange: 'rgb(255, 172, 98)',
        grey: 'rgb(204, 204, 204)',
        brown: '#4e342e',
        deep_orange: '#e64a19',
        dark_grey: '#455a64',
        pink: '#d81b60',
        teal: '#00695c',
        cyan: '#00bcd4',
        lime: '#afb42b',
        light_green: '#689f38',
        amber: '#ffa000'
    };

    function isTransparent(colorValue) {
        if (!colorValue) {
            return true;
        }

        var value = String(colorValue).trim().toLowerCase();
        return value === 'transparent' || value === 'rgba(0, 0, 0, 0)';
    }

    function normalizeLabel(value) {
        return (value || '').toString().trim().toLowerCase();
    }

    function getCategoryLabel(taskCard) {
        if (!taskCard) {
            return '';
        }

        var categoryChip = taskCard.querySelector('.task-board-category');
        if (!categoryChip) {
            return '';
        }

        return normalizeLabel(categoryChip.textContent || '');
    }

    function getCategoryBorderColor(taskCard) {
        if (!taskCard) {
            return '';
        }

        var categoryChip = taskCard.querySelector('.task-board-category');
        if (!categoryChip) {
            return '';
        }

        var computed = window.getComputedStyle(categoryChip);
        var borderColor = computed.borderTopColor || computed.borderColor || '';
        var backgroundColor = computed.backgroundColor || '';

        if (!isTransparent(borderColor)) {
            return borderColor;
        }

        if (!isTransparent(backgroundColor)) {
            return backgroundColor;
        }

        return '';
    }

    function getCategoryColorId(taskCard) {
        if (!taskCard) {
            return '';
        }

        var categoryChip = taskCard.querySelector('.task-board-category');
        if (!categoryChip || !categoryChip.classList) {
            return '';
        }

        for (var i = 0; i < categoryChip.classList.length; i++) {
            var className = categoryChip.classList[i];
            if (className.indexOf('color-') === 0 && className.length > 6) {
                return className.substring(6);
            }
        }

        return '';
    }

    function clearCategoryBorder(taskCard) {
        taskCard.classList.remove('dhtmlx-category-border');
        taskCard.classList.remove('dhtmlx-category-border-none');
        taskCard.style.removeProperty('--dhtmlx-category-border-color');
        taskCard.style.removeProperty('border-color');
        taskCard.style.removeProperty('border-width');
        taskCard.style.removeProperty('border-style');
    }

    function applyNoCategoryBorder(taskCard) {
        taskCard.classList.remove('dhtmlx-category-border');
        taskCard.classList.add('dhtmlx-category-border-none');
        taskCard.style.removeProperty('--dhtmlx-category-border-color');
        taskCard.style.borderColor = '#8a8f98';
        taskCard.style.borderWidth = '2px';
        taskCard.style.borderStyle = taskCard.classList.contains('task-board-status-closed') ? 'dotted' : 'solid';
    }

    function applyCategoryBorder(taskCard) {
        if (!taskCard || !taskCard.classList || !taskCard.classList.contains('task-board')) {
            return;
        }

        var categoryId = parseInt(taskCard.getAttribute('data-category-id') || '0', 10) || 0;
        if (categoryId <= 0) {
            var categoryLabel = getCategoryLabel(taskCard);
            categoryId = categoryIdByLabel[categoryLabel] || 0;
        }
        if (categoryId <= 0) {
            applyNoCategoryBorder(taskCard);
            return;
        }

        var borderColor = categoryColorByCategoryId[categoryId] || '';
        var colorId = getCategoryColorId(taskCard);
        if (!borderColor && colorId && BORDER_COLOR_BY_ID[colorId]) {
            borderColor = BORDER_COLOR_BY_ID[colorId];
        }
        if (!borderColor) {
            borderColor = getCategoryBorderColor(taskCard);
        }
        if (!borderColor || isTransparent(borderColor)) {
            borderColor = '#bdc3c7';
        }

        taskCard.classList.remove('dhtmlx-category-border-none');
        taskCard.classList.add('dhtmlx-category-border');
        taskCard.style.setProperty('--dhtmlx-category-border-color', borderColor);
        taskCard.style.borderColor = borderColor;
        taskCard.style.borderWidth = '2px';
        taskCard.style.borderStyle = taskCard.classList.contains('task-board-status-closed') ? 'dotted' : 'solid';
    }

    function applyAllCategoryBorders() {
        var cards = document.querySelectorAll('#board .task-board');
        for (var i = 0; i < cards.length; i++) {
            applyCategoryBorder(cards[i]);
        }
    }

    function getProjectId() {
        try {
            var url = new URL(window.location.href);
            var projectId = parseInt(url.searchParams.get('project_id') || '0', 10) || 0;
            if (projectId > 0) {
                return projectId;
            }
        } catch (e) {
            // Ignore and fallback below
        }

        try {
            var path = window.location.pathname || '';
            var match = path.match(/\/board\/(\d+)(?:\/|$)/) || path.match(/\/project\/(\d+)\/board(?:\/|$)/);
            if (match && match[1]) {
                return parseInt(match[1], 10) || 0;
            }
        } catch (err) {
            // Ignore and fallback below
        }

        var board = document.getElementById('board');
        var taskCard = board ? board.querySelector('.task-board[data-task-url]') : null;
        if (taskCard) {
            var taskUrl = taskCard.getAttribute('data-task-url') || '';
            try {
                var parsedTaskUrl = new URL(taskUrl, window.location.origin);
                return parseInt(parsedTaskUrl.searchParams.get('project_id') || '0', 10) || 0;
            } catch (err) {
                return 0;
            }
        }

        return 0;
    }

    function getAppBasePath() {
        var statusUrl = document.body ? document.body.getAttribute('data-status-url') : '';
        if (statusUrl) {
            try {
                var parsed = new URL(statusUrl, window.location.origin);
                return parsed.pathname || '/';
            } catch (err) {
                // Ignore and fallback below
            }
        }

        return '/';
    }

    function fetchCategoryColors(projectId) {
        if (projectId <= 0 || typeof window.fetch !== 'function') {
            return;
        }

        var endpoint = getAppBasePath()
            + '?controller=TaskGanttController&action=getProjectMembers&plugin=DhtmlGantt&project_id='
            + encodeURIComponent(projectId);

        window.fetch(endpoint, {
            method: 'GET',
            headers: { 'Accept': 'application/json' }
        })
            .then(function (response) {
                return response.json();
            })
            .then(function (payload) {
                if (!payload || payload.result !== 'ok' || !Array.isArray(payload.groups)) {
                    return;
                }

                var map = {};
                var labelMap = {};
                for (var i = 0; i < payload.groups.length; i++) {
                    var entry = payload.groups[i] || {};
                    var key = parseInt(entry.key || '0', 10) || 0;
                    if (key > 0 && (entry.border || entry.color)) {
                        map[key] = entry.border || entry.color;
                    }
                    if (key > 0 && entry.label) {
                        labelMap[normalizeLabel(entry.label)] = key;
                    }
                }

                categoryColorByCategoryId = map;
                categoryIdByLabel = labelMap;
                applyAllCategoryBorders();
            })
            .catch(function () {
                // Keep fallback logic when endpoint is unavailable.
            });
    }

    function hideMilestoneCards() {
        var cards = document.querySelectorAll('#board .task-board[data-task-id]');
        for (var i = 0; i < cards.length; i++) {
            var taskId = parseInt(cards[i].getAttribute('data-task-id') || '0', 10);
            if (taskId > 0 && milestoneTaskIdSet[taskId]) {
                cards[i].style.display = 'none';
            }
        }
    }

    function fetchMilestoneIds(projectId) {
        if (projectId <= 0 || typeof window.fetch !== 'function') {
            return;
        }

        var endpoint = getAppBasePath()
            + '?controller=TaskGanttController&action=getMilestones&plugin=DhtmlGantt&project_id='
            + encodeURIComponent(projectId);

        window.fetch(endpoint, {
            method: 'GET',
            headers: { 'Accept': 'application/json' }
        })
            .then(function (response) {
                return response.json();
            })
            .then(function (payload) {
                if (!payload || payload.result !== 'ok' || !Array.isArray(payload.milestone_ids)) {
                    return;
                }

                milestoneTaskIdSet = {};
                for (var i = 0; i < payload.milestone_ids.length; i++) {
                    milestoneTaskIdSet[payload.milestone_ids[i]] = true;
                }

                hideMilestoneCards();
            })
            .catch(function () {
                // Silently ignore when endpoint is unavailable
            });
    }

    function initBoardCategoryBorders() {
        var board = document.getElementById('board');
        if (!board) {
            return;
        }

        var projectId = getProjectId();
        applyAllCategoryBorders();
        fetchCategoryColors(projectId);
        fetchMilestoneIds(projectId);

        var scheduled = false;
        var observer = new MutationObserver(function () {
            if (scheduled) {
                return;
            }

            scheduled = true;
            window.requestAnimationFrame(function () {
                scheduled = false;
                applyAllCategoryBorders();
                hideMilestoneCards();
            });
        });

        observer.observe(board, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['class', 'style', 'data-category-id']
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initBoardCategoryBorders);
    } else {
        initBoardCategoryBorders();
    }
})();
