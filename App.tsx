import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, ActivityIndicator, useWindowDimensions, AppState, Alert, BackHandler } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import LoginScreen from './src/screens/LoginScreen';
import NotesListScreen from './src/screens/NotesListScreen';
import NoteEditorScreen from './src/screens/NoteEditorScreen';
import FoldersScreen from './src/screens/FoldersScreen';
import TrashScreen from './src/screens/TrashScreen';
import SettingsScreen from './src/screens/SettingsScreen';
import AiScreen from './src/screens/AiScreen';
import TasksScreen from './src/screens/TasksScreen';
import LockScreen from './src/screens/LockScreen';
import TagsScreen from './src/screens/TagsScreen';
import VersionsScreen from './src/screens/VersionsScreen';
import RemindersScreen from './src/screens/RemindersScreen';
import GraphScreen from './src/screens/GraphScreen';
import KanbanScreen from './src/screens/KanbanScreen';
import { PoznoteClient, type Note } from './src/api';
import { loadServer, getAppLock, saveServer } from './src/api/store';
import { flushQueue, queueSize } from './src/api/offlineQueue';
import { processUploadQueue, uploadQueueSize } from './src/api/uploadQueue';
import NetInfo from '@react-native-community/netinfo';
import { clearAllLocalData } from './src/api/localData';
// App-Group-Zugriff: schreibt/löscht die Server-Zugangsdaten für Widget + Share-Extension
import { saveServerConfig, clearServerConfig, readValue, removeValue, saveValue,
  reloadWidget, exportSharedAttachment, deleteSharedAttachment } from './modules/pozume-app-group';
import { installCrashHandler } from './src/api/crashLog';
import * as Linking from 'expo-linking';
import { loadLocaleOverride, onLocaleChange, t } from './src/i18n';
import { usePalette, loadThemeOverride, onThemeChange } from './src/theme';

type Route =
  | { name: 'list' }
  | { name: 'editor'; note: Note | null; drawing?: boolean; prefill?: { heading: string; content: string } | null; initialAttachment?: { uri: string; name?: string; mimeType?: string } | null }
  | { name: 'folders' }
  | { name: 'folderNotes'; folderId: number; folderName: string }
  | { name: 'trash' }
  | { name: 'settings' }
  | { name: 'tagNotes'; tag: string }
  | { name: 'tags' }
  | { name: 'versions'; noteId: number }
  | { name: 'reminders' }
  | { name: 'graph' }
  | { name: 'kanban'; folderId: number; folderName: string }
  | { name: 'archive' }
  | { name: 'ai' }
  | { name: 'tasks' };

/**
 * Android-Zurück-Taste: Hierarchie der Ansichten. Ohne diesen Mapping würde
 * die Hardware-/Gesten-Zurück-Taste auf jeder Unteransicht die App beenden
 * (React Native hat kein Navigation-Back-Verhalten für eigene route-States).
 * null = Wurzelansicht, dort gilt das Standardverhalten (App beenden).
 * Die Zuordnung folgt den onBack-Rückgaben der Screens.
 */
const BACK_PARENT: Partial<Record<Route['name'], Route>> = {
  editor: { name: 'list' },
  folders: { name: 'list' },
  folderNotes: { name: 'folders' },
  kanban: { name: 'list' },
  trash: { name: 'list' },
  settings: { name: 'list' },
  tagNotes: { name: 'list' },
  tags: { name: 'list' },
  versions: { name: 'list' },
  reminders: { name: 'list' },
  graph: { name: 'list' },
  archive: { name: 'list' },
  ai: { name: 'list' },
  tasks: { name: 'list' },
};

function AppInner() {
  const palette = usePalette();
  const [client, setClient] = useState<PoznoteClient | null>(null);
  const [booting, setBooting] = useState(true);
  const [locked, setLocked] = useState(false);
  // App-Lock aktiv? (Ref, damit der AppState-Listener aktuellen Stand sieht)
  const lockEnabledRef = useRef(false);
  const [route, setRoute] = useState<Route>({ name: 'list' });
  const [, forceRender] = useState(0);
  const [allNotes, setAllNotes] = useState<Note[]>([]);
  // Zähler für "Daten wurden geändert" — NotesListScreen lädt bei Erhöhung neu
  const [dataVersion, setDataVersion] = useState(0);
  const { width } = useWindowDimensions();
  const isWide = width >= 768;

  // Absturzprotokoll: globale Fehler aufzeichnen (einmalig)
  useEffect(() => { installCrashHandler(); }, []);

  // Deep-Links: nur das eigene Scheme pozume:// wird behandelt —
  // pozume://note/123 öffnet die Notiz direkt, pozume://home (Widget-Tap)
  // führt zur Liste
  useEffect(() => {
    const open = (url?: string | null) => {
      if (!url || !url.startsWith('pozume://')) return;
      const m = url.match(/^pozume:\/\/note\/(\d+)/);
      if (m) setRoute({ name: 'editor', note: { id: Number(m[1]), heading: '' } });
      else if (url === 'pozume://home') setRoute({ name: 'list' });
    };
    Linking.getInitialURL().then(open).catch(() => {});
    const sub = Linking.addEventListener('url', (e) => open(e.url));
    return () => sub.remove();
  }, []);

  // Boot: Zugangsdaten + App-Lock + Sprach-Override laden
  useEffect(() => {
    (async () => {
      try {
        const stored = await loadServer();
        if (stored) {
          const c = new PoznoteClient(stored);
          // F18: Haupt-Arbeitsbereich kennen, bevor die erste Liste lädt (sonst nimmt
          // der Server den alphabetisch ersten — das Archiv, sobald es existiert).
          await c.resolvePrimaryWorkspace().catch(() => {});
          setClient(c);
          const lockOn = await getAppLock();
          lockEnabledRef.current = lockOn;
          setLocked(lockOn);
          // App-Lock-Zustand in die App Group: Der native Datenschutz-Overlay in
          // AppDelegate.mm (P1-15) verdeckt Inhalte nur bei aktivierter Sperre.
          saveValue('pozume.appLock', lockOn ? '1' : '0');
          loadAllNotes(c);
          // Widget + Share-Extension brauchen die Zugangsdaten aus der App Group
          saveServerConfig(stored);
          // Geteilte Inhalte aus der Share-Extension uebernehmen
          pickPendingShare();
        }
        await loadLocaleOverride();
        await loadThemeOverride();
      } finally {
        setBooting(false);
      }
    })();
  }, []);

  // Bei Sprachwechsel alles neu rendern
  useEffect(() => onLocaleChange(() => forceRender((n) => n + 1)), []);

  // Bei Theme-Wechsel alles neu rendern
  useEffect(() => onThemeChange(() => forceRender((n) => n + 1)), []);

  // Nach erfolgreichem Login: Zugangsdaten persistieren (Keychain + App Group
  // für Widget/Share-Extension) und erste Notizliste laden
  const onConnected = useCallback((c: PoznoteClient) => {
    // F18: Haupt-Arbeitsbereich vor der ersten Liste bestimmen (nicht blockierend —
    // scheitert die Abfrage, bleibt das bisherige Verhalten ohne workspace-Parameter)
    c.resolvePrimaryWorkspace().catch(() => {});
    setClient(c);
    saveServer(c.cfg).catch(() => {});
    saveServerConfig(c.cfg);
    // Widget hat jetzt gueltige Zugangsdaten -> sofort aktualisieren
    reloadWidget();
    loadAllNotes(c);
  }, []);

  /**
   * Geteilte Inhalte aus der Share-Extension uebernehmen (P1-12): Die Extension
   * legt die Inhalte als Queue (JSON-Array, neueste zuletzt) in der App Group
   * ab; hier oeffnet die App den Editor mit Vorbelegung — Ordner und Tags
   * werden vor dem Speichern ausgewaehlt. Es wird nur der neueste Eintrag
   * entnommen; aeltere bleiben liegen und werden beim naechsten Vordergrund-
   * Wechsel abgearbeitet, damit aufeinanderfolgende Shares nicht verloren gehen.
   * Enthaelt der Eintrag ein Bild (imagePath), wird es aus der App Group in den
   * Cache kopiert und dem Editor als Anhang mitgegeben.
   */
  const pickPendingShare = useCallback(() => {
    try {
      const raw = readValue('pozume.pendingShare');
      if (!raw) return;
      const arr = JSON.parse(raw);
      if (!Array.isArray(arr) || arr.length === 0) { removeValue('pozume.pendingShare'); return; }
      const newest = arr[arr.length - 1];
      const rest = arr.slice(0, -1);
      if (rest.length > 0) saveValue('pozume.pendingShare', JSON.stringify(rest));
      else removeValue('pozume.pendingShare');
      if (newest && typeof newest.heading === 'string' && typeof newest.content === 'string') {
        let initialAttachment: { uri: string; name?: string; mimeType?: string } | null = null;
        let sharedSource: string | null = null;
        if (typeof newest.imagePath === 'string' && newest.imagePath) {
          const copied = exportSharedAttachment(newest.imagePath);
          if (copied) {
            initialAttachment = { uri: copied, name: newest.imagePath };
            sharedSource = newest.imagePath;
          }
        }
        // Geteilte Datei (z.B. PDF) — analog zum Bild aus der App Group in den
        // Cache kopieren und dem Editor als initialen Anhang mitgeben (P1-12)
        if (initialAttachment == null && typeof newest.filePath === 'string' && newest.filePath) {
          const copied = exportSharedAttachment(newest.filePath);
          if (copied) {
            initialAttachment = {
              uri: copied,
              name: typeof newest.fileName === 'string' && newest.fileName ? newest.fileName : newest.filePath,
              ...(typeof newest.fileType === 'string' && newest.fileType ? { mimeType: newest.fileType } : {}),
            };
            sharedSource = newest.filePath;
          }
        }
        // Erfolgreich übernommen: Quelldatei aus der App Group löschen, damit
        // SharedAttachments/ nicht bei jedem Share weiter wächst
        if (sharedSource) deleteSharedAttachment(sharedSource);
        setRoute({ name: 'editor', note: null, prefill: { heading: newest.heading, content: newest.content }, initialAttachment });
      }
    } catch {}
  }, []);

  const openNote = useCallback((note: Note) => setRoute({ name: 'editor', note }), []);
  const createNote = useCallback(() => setRoute({ name: 'editor', note: null }), []);
  const createDrawing = useCallback(() => setRoute({ name: 'editor', note: null, drawing: true }), []);
  const closeEditor = useCallback(() => setRoute({ name: 'list' }), []);
  // Nach jedem Speichern/Löschen: Listen, KI-Kontext und Widget aktualisieren
  const onSaved = useCallback(() => {
    setDataVersion((v) => v + 1);
    reloadWidget();
    if (client) loadAllNotes(client);
  }, [client]);
  const onDeleted = useCallback(() => {
    setDataVersion((v) => v + 1);
    setRoute({ name: 'list' });
  }, []);

  const onLockToggle = useCallback((enabled: boolean) => {
    // Aktivieren sperrt die App beim nächsten Start und bei Rückkehr aus dem
    // Hintergrund; Deaktivieren entsperrt sofort.
    lockEnabledRef.current = enabled;
    if (!enabled) setLocked(false);
    // Flag in die App Group spiegeln — der native Overlay (AppDelegate, P1-15)
    // verdeckt die Vorschau nur bei aktiver Sperre
    saveValue('pozume.appLock', enabled ? '1' : '0');
  }, []);

  /**
   * Alle Notizen paginiert laden (P1-14): Für Notizlinks, Link-Picker und
   * Titel-Auflösung — mit Obergrenze, damit große Sammlungen weder lange
   * Startzeiten noch unbegrenzten RAM/Netzverkehr verursachen. Ältere, nicht
   * geladene Notizen findet die Titel-Verknüpfung über die Server-Suche
   * (openNoteByTitle-Fallback im Editor).
   */
  const loadAllNotes = useCallback(async (c: PoznoteClient) => {
    const PAGE = 100;
    const MAX = 1000;
    try {
      const out: Note[] = [];
      let offset = 0;
      let total: number | undefined;
      while (out.length < MAX && out.length < (total ?? Infinity)) {
        const r = await c.listNotes({ limit: PAGE, offset });
        const page = r.notes ?? [];
        if (page.length === 0) break;
        out.push(...page);
        total = r.total;
        offset += PAGE;
      }
      setAllNotes(out.slice(0, MAX));
    } catch {}
  }, []);

  // Offline-Queue: beim Start, bei Rückkehr in den Vordergrund und bei
  // Wiederverbindung abarbeiten
  const flushOffline = useCallback(async () => {
    if (!client) return;
    try {
      if ((await queueSize()) === 0 && (await uploadQueueSize()) === 0) return;
      const res = await flushQueue(client);
      // Wartende Anhänge still nachziehen (P1-8) — der Editor hat sie beim
      // Fehlschlag bereits gemeldet; die Liste aktualisiert sich mit
      const uploads = await processUploadQueue(client).catch(() => null);
      if (res.flushed > 0 || (uploads?.uploaded ?? 0) > 0) {
        setDataVersion((v) => v + 1);
        loadAllNotes(client);
      }
      if (res.flushed > 0) {
        Alert.alert('🪶', t('offline.flushed', { n: res.flushed }));
      }
      // Vom Server endgültig abgelehnte Uploads: Datei liegt weiterhin in der
      // Quelle des Nutzers — hier nur melden, dass sie verworfen wurde
      if ((uploads?.dropped ?? 0) > 0) {
        Alert.alert(t('common.error'), t('offline.uploadsDropped', { n: uploads!.dropped }));
      }
      // Konflikte: Offline-Fassungen liegen als Entwurf in den Notizen bereit
      if (res.conflicts.length > 0) {
        Alert.alert(t('offline.conflictTitle'), t('offline.conflictText', { n: res.conflicts.length }));
      }
    } catch {}
  }, [client, loadAllNotes]);

  useEffect(() => { flushOffline(); }, [flushOffline]);

  // Android: Zurück-Taste/Geste schließt die aktuelle Ansicht (eine Ebene
  // zurück) statt die App zu beenden. Offene Modals fangen den Back-Event
  // selbst ab (onRequestClose), diese Behandlung greift erst darunter.
  // Beim Editor ist das identisch mit dem Schließen-Button: der Editor
  // sichert beim Unmount den Entwurf (siehe NoteEditorScreen).
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (locked) return false;
      const parent = BACK_PARENT[route.name];
      if (!parent) return false;
      setRoute(parent);
      return true;
    });
    return () => sub.remove();
  }, [route, locked]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      // App-Sperre: beim Hintergrundwechsel sperren — schützt auch die
      // Vorschau im App-Wechsler (die Sperransicht wird gerendert)
      if (state === 'background' && lockEnabledRef.current) setLocked(true);
      if (state === 'active') {
        flushOffline();
        pickPendingShare();
      }
    });
    return () => sub.remove();
  }, [flushOffline]);

  // Wiederverbindung (P1-7): Kehrt die Verbindung zurück, während die App
  // durchgehend im Vordergrund bleibt (Flugmodus im Kontrollzentrum,
  // Netzwechsel), feuert kein AppState-Wechsel — NetInfo meldet genau diesen
  // Fall und stößt denselben Flush an. Ist nichts offen, bricht er sofort ab.
  useEffect(() => {
    const sub = NetInfo.addEventListener((state) => {
      if (state.isConnected && state.isInternetReachable !== false) flushOffline();
    });
    return () => sub();
  }, [flushOffline]);

  if (booting) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: palette.bg }}>
        <ActivityIndicator size="large" color={palette.primary} />
      </View>
    );
  }

  if (!client) {
    return (
      <>
        <StatusBar style="auto" />
        <LoginScreen onConnected={onConnected} />
      </>
    );
  }

  if (locked) {
    return (
      <>
        <StatusBar style="auto" />
        <LockScreen onUnlocked={() => setLocked(false)} />
      </>
    );
  }

  if (route.name === 'editor' && isWide) {
    return (
      <>
        <StatusBar style="auto" />
        <View style={{ flex: 1, flexDirection: 'row', backgroundColor: palette.bg }}>
          <View style={{ width: '42%', borderRightWidth: 1, borderRightColor: palette.border }}>
            <NotesListScreen client={client} onOpenNote={openNote} onCreateNote={createNote}
              onCreateDrawing={createDrawing}
              onOpenFolders={() => setRoute({ name: 'folders' })}
              onOpenTrash={() => setRoute({ name: 'trash' })}
              onOpenSettings={() => setRoute({ name: 'settings' })}
              onOpenAi={() => setRoute({ name: 'ai' })}
              onOpenTasks={() => setRoute({ name: 'tasks' })}
              onOpenTags={() => setRoute({ name: 'tags' })}
              onOpenReminders={() => setRoute({ name: 'reminders' })}
              onOpenGraph={() => setRoute({ name: 'graph' })}
              onTagPress={(tag) => setRoute({ name: 'tagNotes', tag })}
              refreshKey={dataVersion} />
          </View>
          <View style={{ flex: 1 }}>
            <NoteEditorScreen key={route.note?.id ?? 'new'}
              client={client}
              note={route.note}
              drawing={route.drawing}
              prefill={route.prefill}
              initialAttachment={route.initialAttachment}
              allNotes={allNotes}
              onClose={closeEditor}
              onSaved={onSaved}
              onDeleted={onDeleted}
              onOpenNote={openNote}
              onOpenVersions={(id) => setRoute({ name: 'versions', noteId: id })}
            />
          </View>
        </View>
      </>
    );
  }

  if (route.name === 'editor') {
    return (
      <>
        <StatusBar style="auto" />
        <NoteEditorScreen key={route.note?.id ?? 'new'}
          client={client}
          note={route.note}
          drawing={route.drawing}
          prefill={route.prefill}
          initialAttachment={route.initialAttachment}
          allNotes={allNotes}
          onClose={closeEditor}
          onSaved={onSaved}
          onDeleted={onDeleted}
          onOpenNote={openNote}
          onOpenVersions={(id) => setRoute({ name: 'versions', noteId: id })}
        />
      </>
    );
  }

  if (route.name === 'versions') {
    return (
      <>
        <StatusBar style="auto" />
        <VersionsScreen client={client} noteId={route.noteId} onBack={() => setRoute({ name: 'list' })} />
      </>
    );
  }

  if (route.name === 'reminders') {
    return (
      <>
        <StatusBar style="auto" />
        <RemindersScreen client={client} onOpenNote={openNote} onBack={() => setRoute({ name: 'list' })} />
      </>
    );
  }

  if (route.name === 'graph') {
    return (
      <>
        <StatusBar style="auto" />
        <GraphScreen client={client} onOpenNote={openNote} onBack={() => setRoute({ name: 'list' })} />
      </>
    );
  }

  if (route.name === 'kanban') {
    return (
      <>
        <StatusBar style="auto" />
        <KanbanScreen client={client} folderId={route.folderId} folderName={route.folderName}
          onOpenNote={openNote} onBack={() => setRoute({ name: 'list' })} />
      </>
    );
  }

  if (route.name === 'archive') {
    return (
      <>
        <StatusBar style="auto" />
        <NotesListScreen
          client={client}
          workspace="Archives"
          title={t('archive.title')}
          onOpenNote={openNote}
          onCreateNote={createNote}
          onBack={() => setRoute({ name: 'list' })}
          refreshKey={dataVersion}
        />
      </>
    );
  }

  if (route.name === 'tags') {
    return (
      <>
        <StatusBar style="auto" />
        <TagsScreen client={client} onBack={() => setRoute({ name: 'list' })} onOpenTag={(tag) => setRoute({ name: 'tagNotes', tag })} />
      </>
    );
  }

  if (route.name === 'tasks') {
    return (
      <>
        <StatusBar style="auto" />
        <TasksScreen client={client} onOpenNote={openNote} onBack={() => setRoute({ name: 'list' })} />
      </>
    );
  }

  if (route.name === 'ai') {
    return (
      <>
        <StatusBar style="auto" />
        <AiScreen client={client} notes={allNotes} onBack={() => setRoute({ name: 'list' })} />
      </>
    );
  }

  if (route.name === 'settings') {
    return (
      <>
        <StatusBar style="auto" />
        <SettingsScreen
          client={client}
          onLockChange={onLockToggle}
          // Logout: Client zurücksetzen, App-Group-Zugangsdaten und alle lokalen
          // Inhalte (Cache, Entwürfe, Offline-Queue) löschen — ein neues Konto
          // darf keine Daten des vorherigen sehen
          onLoggedOut={async () => {
            setClient(null);
            setRoute({ name: 'list' });
            clearServerConfig();
            // Wartende Share-Einträge des alten Kontos verwerfen (Kontotrennung)
            removeValue('pozume.pendingShare');
            // Widget zeigt sonst bis zu 1 h alte Daten mit ungueltigen Zugangsdaten
            reloadWidget();
            // Lokale Inhalte (Cache, Entwürfe, Offline-Queue, Anhänge) loeschen,
            // erst danach darf ein neues Konto Daten schreiben — daher wirklich
            // abgewartet und nicht nur angestossen (P0-5: kein Zeitfenster mit
            // Restdaten des vorherigen Kontos)
            await clearAllLocalData().catch(() => {});
          }}
          onOpenArchive={() => setRoute({ name: 'archive' })}
          onBack={() => setRoute({ name: 'list' })}
        />
      </>
    );
  }

  if (route.name === 'tagNotes') {
    return (
      <>
        <StatusBar style="auto" />
        <NotesListScreen
          client={client}
          tag={route.tag}
          title={`#${route.tag}`}
          onOpenNote={openNote}
          onCreateNote={createNote}
          onBack={() => setRoute({ name: 'list' })}
          refreshKey={dataVersion}
        />
      </>
    );
  }

  if (route.name === 'trash') {
    return (
      <>
        <StatusBar style="auto" />
        <TrashScreen client={client} onBack={() => setRoute({ name: 'list' })} />
      </>
    );
  }

  if (route.name === 'folders') {
    return (
      <>
        <StatusBar style="auto" />
        <FoldersScreen
          client={client}
          onOpenFolder={(f) => setRoute({ name: 'folderNotes', folderId: f.id, folderName: f.name })}
          onOpenKanban={(f) => setRoute({ name: 'kanban', folderId: f.id, folderName: f.name })}
          onBack={() => setRoute({ name: 'list' })}
        />
      </>
    );
  }

  if (route.name === 'folderNotes') {
    return (
      <>
        <StatusBar style="auto" />
        <NotesListScreen
          client={client}
          folderId={route.folderId}
          title={route.folderName}
          onOpenNote={openNote}
          onCreateNote={createNote}
          onBack={() => setRoute({ name: 'folders' })}
          refreshKey={dataVersion}
        />
      </>
    );
  }

  if (route.name === 'list' && isWide) {
    return (
      <>
        <StatusBar style="auto" />
        <View style={{ flex: 1, flexDirection: 'row', backgroundColor: palette.bg }}>
          <View style={{ width: '42%', borderRightWidth: 1, borderRightColor: palette.border }}>
            <NotesListScreen client={client} onOpenNote={openNote} onCreateNote={createNote}
              onCreateDrawing={createDrawing}
              onOpenFolders={() => setRoute({ name: 'folders' })}
              onOpenTrash={() => setRoute({ name: 'trash' })}
              onOpenSettings={() => setRoute({ name: 'settings' })}
              onOpenAi={() => setRoute({ name: 'ai' })}
              onOpenTasks={() => setRoute({ name: 'tasks' })}
              onOpenTags={() => setRoute({ name: 'tags' })}
              onOpenReminders={() => setRoute({ name: 'reminders' })}
              onOpenGraph={() => setRoute({ name: 'graph' })}
              onTagPress={(tag) => setRoute({ name: 'tagNotes', tag })}
              refreshKey={dataVersion} />
          </View>
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ fontSize: 64, marginBottom: 16, opacity: 0.4 }}>🪶</Text>
            <Text style={{ color: palette.textMuted, fontSize: 16 }}>
              {t('ipad.pickNote')}
            </Text>
          </View>
        </View>
      </>
    );
  }

  return (
    <>
      <StatusBar style="auto" />
      <NotesListScreen client={client} onOpenNote={openNote} onCreateNote={createNote}
        onCreateDrawing={createDrawing}
        onOpenFolders={() => setRoute({ name: 'folders' })}
        onOpenTrash={() => setRoute({ name: 'trash' })}
        onOpenSettings={() => setRoute({ name: 'settings' })}
        onTagPress={(tag) => setRoute({ name: 'tagNotes', tag })}
        onOpenAi={() => setRoute({ name: 'ai' })}
        onOpenTasks={() => setRoute({ name: 'tasks' })}
        onOpenTags={() => setRoute({ name: 'tags' })}
        onOpenReminders={() => setRoute({ name: 'reminders' })}
        onOpenGraph={() => setRoute({ name: 'graph' })}
        refreshKey={dataVersion} />
    </>
  );
}

/** SafeAreaProvider ist Pflicht, damit die SafeAreaView-Instanzen der Screens Insets liefern */
export default function App() {
  return (
    <SafeAreaProvider>
      <AppInner />
    </SafeAreaProvider>
  );
}
