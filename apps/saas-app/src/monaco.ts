import * as monaco from 'monaco-editor';
import { loader } from '@monaco-editor/react';
import { setupMonacoWorkers } from './monacoWorkers';

// @monaco-editor/react fetches the editor from a public CDN unless it is handed
// the module. A closed network cannot reach the CDN, so the editor and its
// workers come from this bundle.
loader.config({ monaco });
setupMonacoWorkers();
