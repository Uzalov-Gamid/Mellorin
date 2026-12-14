# Reporting a problem

Use a private report to the repository owner when a bug involves private data. A safe reproducer uses invented calendar entries. Never attach a real database, a feed link containing a private token, account configuration or a user's notes to a public issue.

The calendar starts offline. Every external data source must have a clear scope, a visible status and a way to disconnect. Imported content is untrusted. Do not execute it, render arbitrary HTML or pass remote text to shell commands. Database changes use a transaction and an expected revision.
