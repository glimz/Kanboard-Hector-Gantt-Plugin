(function () {
    function initProjectGantt() {
        var button = document.getElementById('load-gantt-view');
        var container = document.getElementById('dhtmlx-gantt-container');
        if (!button || !container) {
            return;
        }

        var dataUrl = container.getAttribute('data-gantt-url');
        var totalTasks = document.getElementById('total-tasks');
        if (totalTasks) {
            totalTasks.textContent = '0';
        }

        var ganttInitialized = false;

        button.addEventListener('click', function () {
            container.classList.add('is-visible');

            if (!ganttInitialized && window.gantt) {
                gantt.config.links = { id: 'id', source: 'source', target: 'target', type: 'type' };
                gantt.init('dhtmlx-gantt-container');
                ganttInitialized = true;
            }

            if (!window.gantt || !dataUrl) {
                return;
            }

            fetch(dataUrl, { credentials: 'same-origin' })
                .then(function (response) {
                    if (!response.ok) {
                        throw new Error('HTTP ' + response.status);
                    }
                    return response.json();
                })
                .then(function (json) {
                    if (!json || !Array.isArray(json.data)) {
                        json = { data: [], links: [] };
                    } else if (!Array.isArray(json.links)) {
                        json.links = [];
                    }
                    gantt.clearAll();
                    gantt.parse(json);
                })
                .catch(function (error) {
                    console.error(error);
                });
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initProjectGantt);
    } else {
        initProjectGantt();
    }
})();
