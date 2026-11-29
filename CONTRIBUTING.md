# Developing Mellorin

Start feature branches from `obsidian`. Use short, descriptive branch names and focused commits. Keep changes to views, their data contracts and the tests that exercise them together. [Local development](docs/development.md)

Before opening a pull request, run the plugin and backend tests. For visible changes, also exercise the affected screen inside Obsidian. Describe what changed, how you checked it and any changes to existing vault files or settings. Use synthetic examples in the pull request. Screenshots taken in a working vault can contain private information.

Release notes belong in `CHANGELOG.md`. Keep the plugin manifest and Git release version aligned. Tag a tested commit with `vX.Y.Z`; CI builds the application archive from the tagged source. Keep older releases available for rollback.
