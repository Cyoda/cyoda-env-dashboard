import { useEffect, useMemo, useRef } from 'react';
import { theme } from 'antd';
import { Compartment, EditorState, RangeSetBuilder, StateEffect, StateField, type Extension } from '@codemirror/state';
import { Decoration, EditorView, keymap, lineNumbers, type DecorationSet } from '@codemirror/view';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { json } from '@codemirror/lang-json';
import { SearchCursor } from '@codemirror/search';
import { setDiagnostics, type Diagnostic } from '@codemirror/lint';
import { defaultKeymap } from '@codemirror/commands';
import { tags } from '@lezer/highlight';
import { useDarkTheme, useValueColours } from './themeMode';

export interface CodeViewProps {
  text: string;
  /** The accessible name of the text. */
  label: string;
  /** Marks every match, ignoring case. */
  query?: string;
  /** Which match, from 0, is the current one: it is scrolled into view. */
  hit?: number;
  onHits?(count: number): void;
  /** Given: the text can be changed. */
  onChange?(text: string): void;
  /** Shown at their lines. */
  problems?: { line: number; message: string }[];
  /** Puts the cursor at the start of a line and the focus in the text; a new `at` does it again. */
  goTo?: { line: number; at: number };
  /** The text has a problem, described by the element with this id. */
  invalid?: { describedBy: string };
}

interface Search {
  query: string;
  hit: number;
}

const setSearch = StateEffect.define<Search>();

interface Found {
  search: Search;
  /** Start and end of each match. */
  ranges: [number, number][];
  marks: DecorationSet;
}

const match = Decoration.mark({ class: 'cm-searchMatch' });
const current = Decoration.mark({ class: 'cm-searchMatch cm-searchMatch-selected' });

function find(state: EditorState, search: Search): Found {
  const q = search.query.trim().toLowerCase();
  const ranges: [number, number][] = [];
  const builder = new RangeSetBuilder<Decoration>();
  if (q !== '') {
    const cursor = new SearchCursor(state.doc, q, 0, state.doc.length, (s) => s.toLowerCase());
    while (!cursor.next().done) {
      const { from, to } = cursor.value;
      builder.add(from, to, ranges.length === search.hit ? current : match);
      ranges.push([from, to]);
    }
  }
  return { search, ranges, marks: builder.finish() };
}

const found = StateField.define<Found>({
  create: (state) => find(state, { query: '', hit: -1 }),
  update(value, tr) {
    let search = value.search;
    for (const effect of tr.effects) if (effect.is(setSearch)) search = effect.value;
    if (search === value.search && !tr.docChanged) return value;
    return find(tr.state, search);
  },
  provide: (field) => EditorView.decorations.from(field, (value) => value.marks),
});

/** JSON with line numbers, in the colours of the antd theme. CodeMirror 6. */
export function CodeView({ text, label, query = '', hit = -1, onHits, onChange, problems, goTo, invalid }: CodeViewProps) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView>();
  const look = useRef(new Compartment());
  const editable = useRef(new Compartment());
  const hits = useRef(-1);
  const changed = useRef(onChange);
  changed.current = onChange;
  const reportHits = useRef(onHits);
  reportHits.current = onHits;
  const colours = useColours();
  const readOnly = onChange === undefined;
  const invalidId = invalid?.describedBy;

  useEffect(() => {
    const state = EditorState.create({
      doc: text,
      extensions: [
        lineNumbers(),
        json(),
        found,
        keymap.of(defaultKeymap),
        EditorView.lineWrapping,
        editable.current.of(modeOf(readOnly, label, invalidId)),
        look.current.of(colours),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) changed.current?.(update.state.doc.toString());
        }),
      ],
    });
    view.current = new EditorView({ state, parent: host.current! });
    return () => {
      view.current?.destroy();
      view.current = undefined;
    };
    // Made once; the effects below follow the props.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    view.current?.dispatch({ effects: look.current.reconfigure(colours) });
  }, [colours]);

  useEffect(() => {
    view.current?.dispatch({ effects: editable.current.reconfigure(modeOf(readOnly, label, invalidId)) });
  }, [readOnly, label, invalidId]);

  useEffect(() => {
    const v = view.current;
    if (!v || v.state.doc.toString() === text) return;
    v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: text } });
  }, [text]);

  useEffect(() => {
    const v = view.current;
    if (!v) return;
    v.dispatch({ effects: setSearch.of({ query, hit }) });
    const { ranges } = v.state.field(found);
    if (ranges.length !== hits.current) {
      hits.current = ranges.length;
      reportHits.current?.(ranges.length);
    }
    const at = ranges[hit];
    if (at) v.dispatch({ effects: EditorView.scrollIntoView(at[0], { y: 'center' }) });
  }, [query, hit, text]);

  useEffect(() => {
    const v = view.current;
    if (!v) return;
    const diagnostics: Diagnostic[] = (problems ?? [])
      .filter((p) => p.line >= 1 && p.line <= v.state.doc.lines)
      .map((p) => {
        const line = v.state.doc.line(p.line);
        return { from: line.from, to: line.to, severity: 'error', message: p.message };
      });
    v.dispatch(setDiagnostics(v.state, diagnostics));
  }, [problems, text]);

  useEffect(() => {
    const v = view.current;
    if (!v || !goTo || goTo.line < 1 || goTo.line > v.state.doc.lines) return;
    v.dispatch({
      selection: { anchor: v.state.doc.line(goTo.line).from },
      effects: EditorView.scrollIntoView(v.state.doc.line(goTo.line).from, { y: 'center' }),
    });
    v.focus();
    // Only a new request moves the cursor.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [goTo?.at]);

  return <div ref={host} className="code-view" style={{ height: '100%', minHeight: 0 }} />;
}

function modeOf(readOnly: boolean, label: string, describedBy?: string): Extension {
  return [
    EditorState.readOnly.of(readOnly),
    EditorView.contentAttributes.of({
      // Focusable already, as an editable element; said so, so that the box around it counts as one that can
      // be scrolled by keyboard (WCAG 2.1.1) once the text is longer than the box.
      tabindex: '0',
      'aria-label': label,
      'aria-readonly': String(readOnly),
      ...(describedBy ? { 'aria-invalid': 'true', 'aria-describedby': describedBy } : {}),
    }),
  ];
}

/** The theme of the editor and of the JSON, from the antd tokens, light or dark. */
function useColours(): Extension {
  const { token } = theme.useToken();
  const dark = useDarkTheme();
  const values = useValueColours();
  return useMemo(() => {
    const background = `var(--refine-bg-elevated, ${token.colorBgContainer})`;
    const look = EditorView.theme(
      {
        '&': { height: '100%', color: token.colorText, backgroundColor: background, fontSize: '13px' },
        '.cm-scroller': { fontFamily: token.fontFamilyCode, lineHeight: '1.6' },
        '.cm-content': { caretColor: token.colorText },
        '.cm-gutters': {
          backgroundColor: background,
          color: token.colorTextSecondary,
          borderRight: `1px solid ${token.colorBorderSecondary}`,
        },
        '&.cm-focused': { outline: `2px solid ${token.colorText}`, outlineOffset: '-2px' },
        '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
          backgroundColor: token.controlItemBgActive,
        },
        '.cm-searchMatch': {
          backgroundColor: token.yellow3,
          boxShadow: `0 0 0 1px ${token.colorWarningBorder}`,
          borderRadius: '2px',
        },
        '.cm-searchMatch-selected': { boxShadow: `0 0 0 2px ${token.colorText}` },
      },
      { dark },
    );
    const syntax = HighlightStyle.define([
      { tag: tags.propertyName, color: token.colorText, fontWeight: '600' },
      { tag: tags.string, color: token.colorText },
      { tag: tags.number, color: values.number },
      { tag: tags.bool, color: values.boolean },
      { tag: tags.null, color: token.colorTextSecondary, fontWeight: '600' },
      { tag: [tags.brace, tags.squareBracket, tags.separator, tags.punctuation], color: token.colorTextSecondary },
    ]);
    return [look, syntaxHighlighting(syntax)];
  }, [token, dark, values.number, values.boolean]);
}
