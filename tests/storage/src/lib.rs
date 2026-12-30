// Test the exact native storage source independently of the desktop WebView.
#![allow(dead_code)]
#[path = "../../../src-tauri/src/classes.rs"]
mod classes;
#[path = "../../../src-tauri/src/grouping.rs"]
mod grouping;
#[path = "../../../src-tauri/src/storage.rs"]
mod storage;
#[path = "../../../src-tauri/src/backups.rs"]
mod backups;

#[path = "../../../src-tauri/src/lifecycle.rs"]
mod lifecycle;

#[path = "../../../src-tauri/src/rooms.rs"]
mod rooms;

#[path = "../../../src-tauri/src/plans.rs"]
mod plans;

#[path = "../../../src-tauri/src/documents.rs"]
mod documents;

#[path = "../../../src-tauri/src/recovery.rs"]
mod recovery;
