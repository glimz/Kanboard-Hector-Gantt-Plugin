
## Kanboard Hector Gantt Plugin

This plugin adds an advanced DHtmlX-based Gantt chart view for Kanboard
projects, including sprint support, dependency arrows, workload view,
and dark-mode friendly styling.

### Deployment / Installation

1. **Download the plugin code**
   - If you use the GitHub **“Download ZIP”** button, GitHub will create a folder like `Kanboard-Hector-Gantt-Plugin-main` after you unzip.
2. **Ensure the folder name matches the plugin id**
   - The plugin uses the folder name as its id. Keep the default folder name, or update the folder name consistently if you customize it.
3. **Copy into Kanboard**
   - Move the plugin folder into your Kanboard `plugins/` directory (for example: `KANBOARD_ROOT/plugins/<plugin-folder>`).
4. **Verify assets**
   - Ensure the DHtmlX assets are available under `plugins/<plugin-folder>/Assets/` (already included in this repo).
5. **Open the Gantt view in Kanboard**
   - In Kanboard, go to a project and use the `Gantt` view switcher in the header to open the chart.

No additional configuration is required for a default setup.

### Developer Notes

For maintainers who need to modify behavior:

- See `KB_COMMENT_TABLE.md` for the KB_* tag index used in comments.
- The main frontend entrypoint is `Assets/dhtmlx-init.js`.
- Styling is split between:
  - Vendor CSS: `Assets/dhtmlxgantt.css`
  - Theme CSS: `Assets/gantt-theme.css`
  - Override CSS: `Assets/gantt-overrides.css`

