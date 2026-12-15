import * as monaco from 'monaco-editor/editor';
import 'monaco-editor/features/register.all';
// Two features that the line above leaves out: "Paste As" and "Move Selected Text".
import 'monaco-editor/editor/contrib/dropOrPasteInto/browser/copyPasteContribution';
import 'monaco-editor/editor/contrib/caretOperations/browser/caretOperations';
import * as json from 'monaco-editor/languages/features/json/register';
import { loader } from '@monaco-editor/react';
import editorWorker from 'monaco-editor/editor/editor.worker?worker';
import jsonWorker from 'monaco-editor/languages/features/json/json.worker?worker';

// @monaco-editor/react fetches the editor from a public CDN unless it is handed
// the module. A closed network cannot reach the CDN, so the editor and its
// workers come from this bundle. JSON is the only language the screens show;
// the package's main entry would add all the others, and their workers.
loader.config({ monaco: { ...monaco, json } });
window.MonacoEnvironment = {
  getWorker(_: string, label: string) {
    return label === 'json' ? new jsonWorker() : new editorWorker();
  },
};
