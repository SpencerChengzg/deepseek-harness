# SDD requirements workspace

English | [中文](README.zh.md)

The my-ai-infra workflow manages specifications, development, testing and acceptance by feature under `mai-specs/`. Initialization and synchronization maintain this guide, ROADMAP and `_templates/`. A skill invoked on its own covers only its stage and uses its bundled layout when the project has no override.

Each feature uses `NNN-<slug>/`. The my-create-feature initializer counts down from 999, wraps after 000 and skips IDs in the index or existing directories. Neither directory names nor IDs include a Feature- prefix. Start with `BRIEF.md` and `context/_INDEX.md`. Choose requirements, design, review, test and implementation stages according to scope, risk and complexity. Test planning may precede implementation. Close a feature only when current evidence covers every commitment.

Create features with the my-create-feature initializer. Its `template/feature/` owns the layout and BRIEF. The first ROADMAP comes from the same skill. Adapt the PRD, design and test plan outlines in `_templates/` as needed. Existing BRIEF templates remain user files and are ignored for new features.

## Layout and file creation

Initialization creates only BRIEF.md and context/_INDEX.md. Later stages use the bundled layout unless FEATURE_LAYOUT.json overrides it here. Create parent directories when writing the corresponding artifact. The initialFiles field defines initial files. Create auxiliary directories such as spec/diagrams only when needed, without .gitkeep. To customize paths, copy my-create-feature/template/FEATURE_LAYOUT.json into this directory and update the relevant artifacts path. Reinstallation preserves overrides.

Without a project layout, each skill uses its default paths. Initialization and synchronization do not copy the layout automatically. Preserve conflicting files and ask the user which path to keep. The installed my-create-feature/scripts/validate-feature.mjs accepts --feature and an optional --artifact ID. It checks initial files and requested artifacts. Missing future directories are expected. Existing files do not establish completion. Empty directories and placeholders receive warnings only. Without the skill, check paths against the same layout manually.

## Profiles and index

BRIEF records the feature Profile. The installed my-create-feature references/FEATURE_PROFILES.json defines values and the default (standard). The simple and standard profiles share one ID pool and the NNN-slug layout. Choose stages separately. New ROADMAP tables contain ID, title, profile, priority and description. For existing four-column tables, prefix the description with `规格：simple；` or `规格：standard；`. Keep the directory name when changing profiles and reconcile the index from BRIEF.

New simple PRDs and designs use the project’s `_templates/simple/PRD.tmpl.md` and `TECH_DESIGN.tmpl.md`, falling back to the skill’s assets/templates/ when absent. Explicit overrides take precedence. Report broken overrides. Preserve existing documents when updating them. A single artifact override leaves the default profile unchanged. Both profiles share artifact paths. When there is no PRD, record requirements and acceptance criteria in the design. Preserve acceptance IDs and update references when adding a PRD later.
