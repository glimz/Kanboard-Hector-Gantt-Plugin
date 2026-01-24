(function () {
    function updateVersionLabel() {
        var label = document.getElementById('dhtmlx-version');
        if (!label) {
            return;
        }

        if (typeof gantt !== 'undefined') {
            label.textContent = gantt.version || 'Loaded';
        } else {
            label.textContent = 'Not Loaded';
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', updateVersionLabel);
    } else {
        updateVersionLabel();
    }
})();
