---
title: Files
description: Share documents and media in a project, and browse the outputs your runs wrote
---

Every project has **Files**: a folder tree your team can upload documents and media to, next to a read-only `/runs` folder that holds what your Task runs wrote. Open it from **Settings → Files** in the project, or use [`scarn files`](/scarn/reference/cli/#scarn-files) from a terminal.

## Browsing

Files shows one folder at a time, with a breadcrumb of the current path above it. Each row shows its name, when it was last modified, its size, its kind and who last wrote it. Sort by name or by last modified, or filter by kind. The page address keeps the folder, sort and filters, so you can link a teammate to a folder: `settings/files?path=/reports`.

## Searching

The search box looks through the whole project, wherever you are: your files and every run output under `/runs`. It finds anything whose path contains what you type (at least 2 characters), ignoring case, so `weekly` finds `/reports/weekly.md` and `/weekly/summary.pdf` alike. Run outputs match on their path inside their run, not on pipeline, step or Task names.

It also looks inside your text files (Markdown, plain text, CSV, JSON, YAML, HTML, code and the like): a file matches when it contains every word you type, each as the start of a word, ignoring case, so `quarter rev` finds "Quarterly revenue". Only the first 256 KiB of text in files up to 1 MiB is searched; larger files, binary files and run outputs are found by path only. A file you just wrote shows up in content results within a few seconds.

Results list your files whose path matches first, by path, then files that matched only on their content, by path, then run outputs, newest first. Each one shows its full path under its name, and a content match also shows the text around the match; click the path to open the folder it is in, or the name to open the file. Expired run outputs are listed, greyed out; deleted ones are not. Clear the search to go back to the folder you were in.

Click a file to open it in a side panel. Images, video, Markdown, JSON and code (up to 1 MiB of text) preview there; other files show their details and a **Download** button. The panel also says who wrote the file, or which run and step did.

## Folders

Folders come from paths. Uploading `/reports/weekly.md` creates `/reports`, and deleting the last file in a folder removes the folder. There are no empty folders.

A folder's last modified time is the newest of anything inside it. A file's changes when it is written; moving or renaming it doesn't change it.

## Uploading, moving and deleting

To upload, click **Upload** or drop files onto the table. They go into the folder you're in; change **Folder** in the dialog to put them somewhere else, or type a new folder name to create it. Uploading over an existing file asks before replacing it.

**Rename or move** takes a new path for a file or a whole folder. **Delete** asks for confirmation; select several files to delete them together.

There are no versions: replacing or deleting a file is final.

Uploading, moving and deleting need the **write** role on the project. People with **read** can browse, preview and download.

## Run outputs

`/runs` holds the files your Task runs produced: screenshots, Playwright traces, videos, logs and bundles. It is organised by pipeline, then run, then step:

```text
/runs/
├── Nightly checks/
│   └── 2026-12-20 14:05 · 3f9a/
│       └── e2e/
│           └── trace.zip
└── Other/
    └── Triage issue/
        └── 2026-12-19 09:12 · 81c0/
```

- Run folders are named by start time, in the project's timezone, and the last 4 characters of the run id, so name order is date order.
- Runs that aren't part of a pipeline run, such as chats and one-off Tasks, are under `/runs/Other/<task name>/`.
- `/runs` is newest first by default.

`/runs` is read-only. Run outputs expire 30 days after they are written; each row shows how long it has left, and an expired output stays listed, greyed out, without its contents. An HTML bundle opens on its bundle page, where you can [share it by link](/scarn/guides/artifact-bundles/).

### Save to Files

To keep a run output past its 30 days, copy it into Files: choose **Save to Files** on its row under `/runs` (or in its preview), or on its artifact page. The dialog suggests `/<file name>`; change it to any path outside `/runs`. Saving over an existing file asks before replacing it. A bundle is saved as a folder: the path you give is the folder, and its files keep their paths inside it.

The copy records you as who wrote it and links back to the Task run that produced it. A bundle is saved all or nothing: if any of its files can't be written, because a file is in the way or a limit would be passed, none are. An expired output can't be saved. Saving needs the **write** role; from a terminal, use [`scarn files save`](/scarn/reference/cli/#scarn-files-save-id-path).

Files outside `/runs` are kept until someone deletes them. Steps can read and write them too, in the folders their grants name: code steps through `context.files`, agent steps through the `scarn-files-*` tools. See [Keep files between runs](/scarn/guides/steps/#keep-files-between-runs).

## Limits

| Limit             | Value                                                       |
| ----------------- | ----------------------------------------------------------- |
| File size         | 100 MiB                                                     |
| Path length       | 512 characters                                              |
| Files per project | 5,000 on the free plan (Scarn cloud); none when self-hosted |
| Storage           | Counts toward your organization's storage                   |

The usage bar at the top of Files shows the project's file count and storage. An organization's usage panel lists project files as **Files** in its storage breakdown.
