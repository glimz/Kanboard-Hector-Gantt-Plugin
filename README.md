
## Kanboard Hector Gantt Plugin

Advanced DHtmlX-based Gantt charts for Kanboard projects. Includes sprint support, dependency arrows, workload view, and dark-mode friendly styling.

### Compatibility

Tested with Kanboard `>=1.2.3`. If you need a tighter compatibility range, update it in `Plugin.php` and release notes.

### Installation

1. Download the release ZIP (not the GitHub auto-generated source ZIP).
2. Ensure the extracted folder name is exactly `DhtmlGantt`.
3. Copy the folder into `KANBOARD_ROOT/plugins/DhtmlGantt`.
4. Verify assets exist under `plugins/DhtmlGantt/Assets/`.
5. In a project, use the `Gantt` view switcher in the header.

No additional configuration is required for a default setup.

### Configuration

Admin settings are available under `Settings -> Plugins -> Hector Gantt`:
- Default task sorting and default view mode
- Default search query and excluded columns
- Dependency link IDs and hierarchy link IDs

### Upgrade Notes

- Always replace the full `plugins/DhtmlGantt` folder with the new release ZIP content.
- If you changed link IDs or custom settings, re-check them after upgrade.

### Developer Notes

- Comment index: `KB_COMMENT_TABLE.md`
- Main frontend entrypoint: `Assets/dhtmlx-init.js`
- Styling layers:
  - Vendor CSS: `Assets/dhtmlxgantt.css`
  - Theme CSS: `Assets/gantt-theme.css`
  - Overrides: `Assets/gantt-overrides.css`

### License

This plugin is MIT licensed. It bundles DHtmlX Gantt, which is dual-licensed (GPL 2.0 or commercial). Ensure your usage complies with the DHtmlX license terms.

