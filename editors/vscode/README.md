# LocalSutra report view

This folder is a VS Code extension with no npm dependencies. It contributes an Explorer view named **LocalSutra report**.

Set `localsutra.reportPath` to the absolute path of one local report JSON file. The view reads that file and shows its `verdict` string.

The extension uses the VS Code view API and Node's file reader. It does not use a network API. This copy was not packaged with vsce.
