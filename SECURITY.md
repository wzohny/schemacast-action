# Security Policy

## Supported versions

Security fixes are provided for the latest release of Schemacast Visual Diff.

## Reporting a vulnerability

Please report security vulnerabilities privately through GitHub's **Report a vulnerability** feature under the **Security** tab of [wzohny/schemacast-action](https://github.com/wzohny/schemacast-action/security/advisories/new). Do not open a public issue for a security vulnerability.

Include a description of the issue, the affected version, and steps to reproduce it. Remove any tokens or other sensitive data from your report.

## Usage notes

This action publishes generated reports to workflow summaries, pull request comments, and, with the default storage setting, a repository branch. Do not pass secrets as report data, and grant the workflow token only the permissions listed in the README.
