import React from 'react';
import { View, Text, StyleSheet, Image, Linking } from 'react-native';
import { usePalette, spacing, typeFor,
  Palette,
} from '../theme';
import MermaidDiagram from './mermaid/MermaidDiagram';

const KEYWORDS = new Set([
  'const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'switch', 'case',
  'class', 'import', 'from', 'export', 'default', 'new', 'async', 'await', 'try', 'catch',
  'finally', 'throw', 'typeof', 'instanceof', 'extends', 'implements', 'interface', 'type',
  'enum', 'public', 'private', 'protected', 'static', 'void', 'def', 'lambda', 'elif',
  'print', 'with', 'as', 'in', 'of', 'this', 'super', 'yield', 'do', 'struct', 'fn', 'match',
]);
const LITERALS = new Set(['true', 'false', 'null', 'undefined', 'None', 'True', 'False', 'NaN']);

interface Token { text: string; kind: 'plain' | 'comment' | 'string' | 'number' | 'keyword' | 'literal' }

/** Eine Code-Zeile in farbige Segmente zerlegen (Strings, Kommentare, Zahlen, Schlüsselwörter) */
function tokenizeLine(line: string): Token[] {
  const re = /(\/\/[^\n]*|#[^\n]*|\/\*[\s\S]*?\*\/)|('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`)|(\b\d+(?:\.\d+)?\b)|([A-Za-z_$][\w$]*)/g;
  const out: Token[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line)) !== null) {
    if (m.index > last) out.push({ text: line.slice(last, m.index), kind: 'plain' });
    if (m[1]) out.push({ text: m[1], kind: 'comment' });
    else if (m[2]) out.push({ text: m[2], kind: 'string' });
    else if (m[3]) out.push({ text: m[3], kind: 'number' });
    else {
      const word = m[4];
      out.push({ text: word, kind: KEYWORDS.has(word) ? 'keyword' : LITERALS.has(word) ? 'literal' : 'plain' });
    }
    last = m.index + m[0].length;
  }
  if (last < line.length) out.push({ text: line.slice(last), kind: 'plain' });
  return out;
}

/** Leichter Markdown-Renderer: Überschriften, Listen, Fettdruck, Code, Quotes, Code-Blöcke.
 *  Interne Notizlinks ([[Notiztitel]] und pozume://note/ID) werden tappbar. */
export default function MarkdownView({
  content,
  onOpenNoteId,
  onOpenNoteTitle,
  imageSource,
}: {
  content: string;
  onOpenNoteId?: (id: number) => void;
  onOpenNoteTitle?: (title: string) => void;
  /**
   * F07: Bild-URL aus dem Markdown in eine Image-Source umsetzen (relative Server-URLs
   * absolut machen, Auth-Header nur für den eigenen Server). Ohne Prop: Platzhalter.
   */
  imageSource?: (url: string) => { uri: string; headers?: Record<string, string> } | null;
}) {
  const colors = usePalette();
  const type = typeFor(colors);
  const styles = getStyles(colors, type);
  const lines = content.split('\n');
  const out: React.ReactNode[] = [];

  const renderInline = (text: string, keyBase: string, style: object = {}) => {
    // **fett**, _kursiv_, `code`, [[Notizlink]], pozume://note/ID, [Link](url) in Segmente zerlegen.
    // Kursiv nur mit Wortgrenzen (snake_case-Variablen wie some_var_name dürfen
    // nicht kursiv werden) — daher Nachbarcharaktere prüfen, nicht nur matchen.
    const re = /(\*\*[^*]+\*\*)|(`[^`]+`)|(\[\[[^\]\n]+\]\])|(pozume:\/\/note\/\d+)|(\[([^\]\n]+)\]\(([^)\s]+)\))|(_[^_\n]+_)/g;
    const out: React.ReactNode[] = [];
    let last = 0;
    let i = 0;
    let m: RegExpExecArray | null;
    const pushPlain = (s: string) => {
      if (s) out.push(<Text key={`${keyBase}-p${i++}`} style={style}>{s}</Text>);
    };
    while ((m = re.exec(text)) !== null) {
      pushPlain(text.slice(last, m.index));
      const token = m[0];
      const key = `${keyBase}-${i++}`;
      if (m[1]) {
        out.push(<Text key={key} style={[style, styles.bold]}>{token.slice(2, -2)}</Text>);
      } else if (m[2]) {
        out.push(<Text key={key} style={[style, styles.code]}>{token.slice(1, -1)}</Text>);
      } else if (m[3]) {
        // Wiki-Link [[Notiztitel]] — öffnet die verlinkte Notiz
        const title = token.slice(2, -2);
        out.push(
          <Text
            key={key}
            style={[style, styles.noteLink]}
            onPress={onOpenNoteTitle ? () => onOpenNoteTitle(title) : undefined}
          >
            {title}
          </Text>,
        );
      } else if (m[4]) {
        const deep = token.match(/^pozume:\/\/note\/(\d+)$/);
        if (deep) {
          out.push(
            <Text
              key={key}
              style={[style, styles.noteLink]}
              onPress={onOpenNoteId ? () => onOpenNoteId(Number(deep[1])) : undefined}
            >
              🪶
            </Text>,
          );
        } else {
          out.push(<Text key={key} style={style}>{token}</Text>);
        }
      } else if (m[5]) {
        // F07: Weblink [Text](url) — klickbar statt Rohtext; nur http(s)
        const label = m[6] ?? token;
        const url = m[7] ?? '';
        out.push(
          <Text
            key={key}
            style={[style, styles.noteLink]}
            onPress={/^https?:\/\//i.test(url) ? () => { Linking.openURL(url).catch(() => {}); } : undefined}
          >
            {label}
          </Text>,
        );
      } else {
        // Kursiv: Nachbarn dürfen keine Buchstaben/Ziffern sein (snake_case)
        const prev = m.index > 0 ? text[m.index - 1] : '';
        const next = m.index + token.length < text.length ? text[m.index + token.length] : '';
        if (!/[A-Za-z0-9_]/.test(prev) && !/[A-Za-z0-9_]/.test(next)) {
          out.push(<Text key={key} style={[style, styles.italic]}>{token.slice(1, -1)}</Text>);
        } else {
          out.push(<Text key={key} style={style}>{token}</Text>);
        }
      }
      last = m.index + token.length;
    }
    pushPlain(text.slice(last));
    return out;
  };

  let i = 0;
  let key = 0;
  while (i < lines.length) {
    const line = lines[i];
    const k = `l${key++}`;
    // Eingezäunter Code-Block: ```lang ... ```
    const fence = line.trim().match(/^```(\w*)$/);
    if (fence) {
      const lang = fence[1];
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      i++; // schließenden Zaun überspringen
      // Mermaid-Blöcke als Diagramm rendern (2.2); Fallback bei Fehlern übernimmt
      // MermaidDiagram selbst (einklappbarer Quelltext statt leerem Kasten)
      if (lang === 'mermaid') {
        out.push(<MermaidDiagram key={k} code={codeLines.join('\n')} />);
      } else {
        out.push(
          <View key={k} style={styles.codeBlock}>
            {lang ? <Text style={styles.codeLang}>{lang}</Text> : null}
            {codeLines.map((cl, ci) => (
              <Text key={ci} style={styles.codeLine}>
                {tokenizeLine(cl).map((tok, ti) => (
                  <Text key={ti} style={styles[`${tok.kind}Token` as const]}>{tok.text}</Text>
                ))}
                {'\n'}
              </Text>
            ))}
          </View>,
        );
      }
      continue;
    }
    const trimmed = line.trimEnd();
    if (!trimmed.trim()) { out.push(<View key={k} style={styles.gap} />); i++; continue; }
    if (trimmed.startsWith('### ')) {
      out.push(<Text key={k} style={styles.h3}>{renderInline(trimmed.slice(4), k)}</Text>);
    } else if (trimmed.startsWith('## ')) {
      out.push(<Text key={k} style={styles.h2}>{renderInline(trimmed.slice(3), k)}</Text>);
    } else if (trimmed.startsWith('# ')) {
      out.push(<Text key={k} style={styles.h1}>{renderInline(trimmed.slice(2), k)}</Text>);
    } else if (trimmed.startsWith('> ')) {
      out.push(
        <View key={k} style={styles.quote}>
          <Text style={styles.quoteText}>{renderInline(trimmed.slice(2), k)}</Text>
        </View>,
      );
    } else if (/^(-{3,}|\*{3,}|_{3,})\s*$/.test(trimmed)) {
      // F07: Trennlinie
      out.push(<View key={k} style={styles.hr} />);
    } else if (/^[-*] \[( |x|X)\] /.test(trimmed)) {
      // F07: Aufgabe - [ ] / - [x] — als Checkbox statt "- [ ] Text"
      const done = /^\*?[-*] \[[xX]\]/.test(trimmed);
      out.push(
        <View key={k} style={styles.li}>
          <Text style={styles.taskBox}>{done ? '☑' : '☐'}</Text>
          <Text style={[styles.liText, done && styles.taskDone]}>{renderInline(trimmed.replace(/^[-*] \[( |x|X)\] /, ''), k)}</Text>
        </View>,
      );
    } else if (/^!\[[^\]]*\]\([^)]+\)\s*$/.test(trimmed)) {
      // F07: Bild in eigener Zeile — gerendert (mit Auth für den eigenen Server) oder Platzhalter
      const mm = trimmed.match(/^!\[([^\]]*)\]\(([^)\s]+)\)/);
      const alt = mm?.[1] ?? '';
      const url = mm?.[2] ?? '';
      const src = imageSource ? imageSource(url) : null;
      if (src && /^https?:\/\//i.test(src.uri)) {
        out.push(<Image key={k} source={src} style={styles.image} resizeMode="contain" accessibilityLabel={alt || 'Bild'} />);
      } else {
        out.push(
          <Text key={k} style={styles.imagePlaceholder} onPress={/^https?:\/\//i.test(url) ? () => { Linking.openURL(url).catch(() => {}); } : undefined}>
            🖼 {alt || url}
          </Text>,
        );
      }
    } else if (trimmed.includes('|') && i + 1 < lines.length && /^\s*\|?\s*:?-{3,}/.test(lines[i + 1])) {
      // F07: Tabelle — Kopfzeile, Trennzeile, Datenzeilen als Raster statt Rohtext
      const cells = (s: string) => s.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
      const head = cells(trimmed);
      const rows: string[][] = [];
      let j = i + 2;
      while (j < lines.length && lines[j].includes('|') && lines[j].trim() !== '') {
        rows.push(cells(lines[j]));
        j++;
      }
      out.push(
        <View key={k} style={styles.table}>
          <View key={`${k}-h`} style={styles.tableRow}>
            {head.map((c, ci) => <Text key={`${k}-h${ci}`} style={[styles.tableCell, styles.tableHead]}>{renderInline(c, `${k}-h${ci}`)}</Text>)}
          </View>
          {rows.map((r, ri) => (
            <View key={`${k}-r${ri}`} style={[styles.tableRow, ri % 2 === 1 && styles.tableRowAlt]}>
              {head.map((_, ci) => <Text key={`${k}-r${ri}c${ci}`} style={styles.tableCell}>{renderInline(r[ci] ?? '', `${k}-r${ri}c${ci}`)}</Text>)}
            </View>
          ))}
        </View>,
      );
      i = j;
      continue;
    } else if (/^[-*] /.test(trimmed)) {
      out.push(
        <View key={k} style={styles.li}>
          <Text style={styles.bullet}>•</Text>
          <Text style={styles.liText}>{renderInline(trimmed.slice(2), k)}</Text>
        </View>,
      );
    } else if (/^\d+\. /.test(trimmed)) {
      const num = trimmed.match(/^(\d+)\. /)?.[1];
      out.push(
        <View key={k} style={styles.li}>
          <Text style={styles.bullet}>{num}.</Text>
          <Text style={styles.liText}>{renderInline(trimmed.replace(/^\d+\. /, ''), k)}</Text>
        </View>,
      );
    } else {
      out.push(<Text key={k} style={styles.para}>{renderInline(trimmed, k)}</Text>);
    }
    i++;
  }

  return <View>{out}</View>;
}

const getStyles = (colors: Palette, type: ReturnType<typeof typeFor>) => StyleSheet.create({
  h1: { fontSize: 24, fontWeight: '800', color: colors.text, marginTop: spacing.md, marginBottom: spacing.sm, letterSpacing: -0.3 },
  h2: { fontSize: 20, fontWeight: '700', color: colors.text, marginTop: spacing.lg, marginBottom: spacing.sm },
  h3: { fontSize: 16, fontWeight: '700', color: colors.text, marginTop: spacing.md, marginBottom: spacing.xs },
  para: { ...type.body, lineHeight: 26 },
  bold: { fontWeight: '700' },
  italic: { fontStyle: 'italic' },
  code: { fontFamily: 'Menlo', fontSize: 14, backgroundColor: colors.primarySoft, color: colors.primaryDark, borderRadius: 4 },
  noteLink: { color: colors.primary, fontWeight: '600', textDecorationLine: 'underline' },
  li: { flexDirection: 'row', marginBottom: 4, paddingRight: spacing.md },
  bullet: { width: 22, color: colors.primary, fontWeight: '700', fontSize: 15 },
  liText: { ...type.body, flex: 1, lineHeight: 24 },
  quote: { borderLeftWidth: 3, borderLeftColor: colors.primary, paddingLeft: spacing.md, marginVertical: spacing.sm },
  quoteText: { ...type.body, color: colors.textMuted, fontStyle: 'italic' },
  // F07: Trennlinie, Aufgaben, Bilder, Tabellen
  hr: { height: 1, backgroundColor: colors.border, marginVertical: spacing.md },
  taskBox: { width: 22, color: colors.primary, fontSize: 15 },
  taskDone: { ...type.body, color: colors.textFaint, textDecorationLine: 'line-through' },
  image: { width: '100%', height: 180, borderRadius: 10, marginVertical: spacing.sm, backgroundColor: colors.bg },
  imagePlaceholder: { ...type.body, color: colors.primary, marginVertical: spacing.xs },
  table: { borderWidth: 1, borderColor: colors.border, borderRadius: 8, marginVertical: spacing.sm, overflow: 'hidden' },
  tableRow: { flexDirection: 'row' },
  tableRowAlt: { backgroundColor: colors.bg },
  tableCell: { ...type.body, fontSize: 14, flex: 1, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, borderRightWidth: 1, borderTopWidth: 1, borderColor: colors.border },
  tableHead: { fontWeight: '700', backgroundColor: colors.primarySoft },
  gap: { height: spacing.sm },
  codeBlock: {
    backgroundColor: colors.bg, borderRadius: 10, borderWidth: 1, borderColor: colors.border,
    padding: spacing.md, marginVertical: spacing.sm,
  },
  codeLang: { fontSize: 10, color: colors.textFaint, marginBottom: 4, textTransform: 'uppercase', letterSpacing: 0.5 },
  codeLine: { fontFamily: 'Menlo', fontSize: 13, lineHeight: 20, color: colors.text },
  plainToken: {},
  commentToken: { color: colors.textFaint, fontStyle: 'italic' },
  stringToken: { color: colors.success },
  numberToken: { color: colors.star },
  keywordToken: { color: colors.primary, fontWeight: '700' },
  literalToken: { color: colors.danger },
});
