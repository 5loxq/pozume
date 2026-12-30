import React, {useCallback, useEffect, useRef, useState, useMemo} from 'react';
import {
  View, Text, FlatList, TouchableOpacity, StyleSheet, ActivityIndicator, TextInput, Alert, RefreshControl, Modal,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { usePalette, spacing, radius, typeFor, shadow,
  Palette,
} from '../theme';
import { t } from '../i18n';
import type { PoznoteClient } from '../api';
import { readCachedFolders, cacheFolders } from '../api/cache';
import FolderPickerSheet from '../components/FolderPickerSheet';
import PromptModal from '../components/PromptModal';

/** Hierarchischer Ordner des Servers (GET /folders?hierarchical=true) */
interface Folder {
  id: number;
  name: string;
  parent_id?: number | null;
  path?: string;
  notes_count?: number;
  workspace?: string | null;
  color_hex?: string | null;
  icon?: string | null;
  children?: Folder[];
  /** Tiefe im Baum (0 = oberste Ebene) — beim Umbrechen gesetzt */
  depth?: number;
}

/** Lucide-Icon-Klassen des Servers -> Emoji für die App-Anzeige */
const FOLDER_ICONS: Array<[string, string]> = [
  ['lucide-briefcase', '💼'], ['lucide-home', '🏠'], ['lucide-lightbulb', '💡'],
  ['lucide-heart', '❤️'], ['lucide-rocket', '🚀'], ['lucide-book', '📚'],
  ['lucide-code', '💻'], ['lucide-shopping-cart', '🛒'], ['lucide-calendar', '📅'],
  ['lucide-star', '⭐'],
];
const iconToEmoji = (icon?: string | null) => FOLDER_ICONS.find(([k]) => k === icon)?.[1] ?? '📁';

interface Props {
  client: PoznoteClient;
  onOpenFolder: (folder: Folder) => void;
  onOpenKanban: (folder: Folder) => void;
  onBack: () => void;
}

/** Baum in flache Liste umbrechen (depth-first); Unterordner eingerückt */
function flattenTree(nodes: Folder[], depth = 0, out: Folder[] = []): Folder[] {
  for (const n of nodes ?? []) {
    out.push({ ...n, depth });
    if (n.children?.length) flattenTree(n.children, depth + 1, out);
  }
  return out;
}

/** Alle IDs eines Teilbaums (der Ordner selbst + alle Unterordner) */
function collectIds(folder: Folder): number[] {
  const out = [folder.id];
  const walk = (nodes?: Folder[]) => {
    for (const n of nodes ?? []) { out.push(n.id); walk(n.children); }
  };
  walk(folder.children);
  return out;
}

export default function FoldersScreen({ client, onOpenFolder, onOpenKanban, onBack }: Props) {
  const colors = usePalette();
  const type = typeFor(colors);
  // StyleSheet.create ist teuer — nur bei Palette-Wechsel neu erzeugen
  const styles = useMemo(() => getStyles(colors, type), [colors]);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [newName, setNewName] = useState('');
  const [firstWorkspace, setFirstWorkspace] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  // Umbenennen (Prompt) und Verschieben (Picker)
  const [renameFolder, setRenameFolder] = useState<Folder | null>(null);
  const [moveFolder, setMoveFolder] = useState<Folder | null>(null);
  // F06: Langdruckmenü und Icon-Auswahl als eigene Bottom-Sheets (siehe folderMenu)
  const [menuFolder, setMenuFolder] = useState<Folder | null>(null);
  const [iconFolder, setIconFolder] = useState<Folder | null>(null);

  const load = useCallback(async (opts: { silent?: boolean } = {}) => {
    if (!opts.silent) setLoading(true);
    try {
      // Ordner je Workspace hierarchisch laden und zusammenführen — GET /folders
      // liefert sonst nur den ersten Workspace und keine Unterordner
      const wsRes = await client.listWorkspaces().catch(() => null);
      const workspaces = (wsRes?.workspaces ?? []).map((w) => w.name);
      if (workspaces.length > 0) setFirstWorkspace(workspaces[0]);
      const lists = await Promise.all(
        (workspaces.length > 0 ? workspaces : [undefined]).map((ws) =>
          client.listFolders(ws, true)
            .then((res) => flattenTree((res.folders ?? []) as Folder[]).map((f) => ({ ...f, workspace: ws })))
            .catch(() => null as Folder[] | null),
        ),
      );
      // Erst wenn ALLE Workspace-Abfragen fehlschlugen, werfen — sonst würde
      // der Cache-Fallback im catch nie greifen und die Liste leer gesetzt
      if (lists.every((l) => l === null)) throw new Error('offline');
      const list = lists.flatMap((l) => l ?? []);
      setFolders(list);
      cacheFolders(list).catch(() => {});
    } catch (e) {
      // Offline: letzten bekannten Stand zeigen
      const cached = await readCachedFolders<Folder[]>();
      if (cached && cached.length > 0) setFolders(cached);
    } finally {
      loadDoneRef.current = true;
      setLoading(false);
      setRefreshing(false);
    }
  }, [client]);

  // Boot: Cache sofort zeigen, dann live aktualisieren. Wenn das Live-Laden
  // inzwischen fertig war, darf der (ältere) Cache die frischen Daten nicht
  // überschreiben.
  const loadDoneRef = useRef(false);
  useEffect(() => {
    readCachedFolders<Folder[]>().then((cached) => {
      if (loadDoneRef.current) return;
      if (cached && cached.length > 0) setFolders(cached);
    });
  }, []);

  useEffect(() => { load(); }, [load]);

  const inputRef = useRef<TextInput>(null);

  const createFolder = async () => {
    const name = newName.trim();
    if (!name) {
      // Leeres Feld: Eingabe fokussieren statt still nichts zu tun
      inputRef.current?.focus();
      return;
    }
    if (creating) return;
    setCreating(true);
    try {
      await client.createFolder(name, firstWorkspace ?? undefined);
      setNewName('');
      await load();
    } catch (e: any) {
      Alert.alert(t('common.error'), e?.message ?? String(e));
    } finally {
      setCreating(false);
    }
  };

  const confirmDeleteFolder = (folder: Folder) => {
    Alert.alert(t('folders.deleteTitle'), t('folders.deleteText', { name: folder.name }), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('common.delete'), style: 'destructive',
        onPress: async () => {
          try {
            await client.deleteFolder(folder.id);
            load({ silent: true });
          } catch (e: any) {
            Alert.alert(t('common.error'), e?.message ?? String(e));
          }
        },
      },
    ]);
  };

  const doRename = async (newNameValue: string) => {
    const folder = renameFolder;
    setRenameFolder(null);
    if (!folder || !newNameValue.trim() || newNameValue.trim() === folder.name) return;
    try {
      await client.renameFolder(folder.id, newNameValue.trim());
      load({ silent: true });
    } catch (e: any) {
      Alert.alert(t('common.error'), e?.message ?? String(e));
    }
  };

  const doMove = async (targetId: number | null) => {
    const folder = moveFolder;
    setMoveFolder(null);
    if (!folder || targetId === folder.id) return;
    try {
      await client.moveFolder(folder.id, targetId);
      load({ silent: true });
    } catch (e: any) {
      Alert.alert(t('common.error'), e?.message ?? String(e));
    }
  };

  /**
   * F06: Langdruckmenü. Bisher war dies ein Alert mit sechs Buttons — React Native
   * zeigt auf Android höchstens drei Schaltflächen in einem Alert, die restlichen
   * (Icon setzen, Löschen, Abbrechen) fielen still weg. Deshalb ein eigenes
   * Bottom-Sheet mit allen Einträgen; dasselbe gilt für die Icon-Auswahl.
   */
  const folderMenu = (folder: Folder) => setMenuFolder(folder);

  const setIcon = async (folder: Folder, key: string) => {
    setIconFolder(null);
    try {
      await client.setFolderIcon(folder.id, key);
      load({ silent: true });
    } catch (e: any) {
      Alert.alert(t('common.error'), e?.message ?? String(e));
    }
  };

  const renderFolder = ({ item }: { item: Folder }) => (
    <TouchableOpacity style={[styles.row, shadow]} activeOpacity={0.7} onPress={() => onOpenFolder(item)} onLongPress={() => folderMenu(item)}>
      <Text style={[styles.icon, item.color_hex ? { color: item.color_hex } : null]}>{iconToEmoji(item.icon)}</Text>
      <View style={styles.nameWrap}>
        <Text style={styles.name} numberOfLines={1}>
          {(item.depth ?? 0) > 0 ? `${'— '.repeat(item.depth ?? 0)}${item.name}` : item.name}
        </Text>
        {item.workspace ? <Text style={styles.wsLabel} numberOfLines={1}>{item.workspace}{item.path && item.path !== item.name ? ` · ${item.path}` : ''}</Text> : null}
      </View>
      {item.notes_count != null && <Text style={styles.count}>{item.notes_count}</Text>}
      <Text style={styles.chevron}>›</Text>
    </TouchableOpacity>
  );

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <View style={styles.header}>
        <View style={styles.titleRow}>
          <TouchableOpacity onPress={onBack} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
            <Text style={styles.back}>←</Text>
          </TouchableOpacity>
          <Text style={styles.title}>{t('nav.folders')}</Text>
          <View style={{ width: 40 }} />
        </View>
        <View style={styles.newRow}>
          <TextInput
            ref={inputRef}
            style={styles.newInput}
            placeholder={t('folders.newPlaceholder')}
            placeholderTextColor={colors.textFaint}
            value={newName}
            onChangeText={setNewName}
            onSubmitEditing={createFolder}
            returnKeyType="done"
          />
          <TouchableOpacity style={[styles.addBtn, creating && { opacity: 0.6 }]} onPress={createFolder} disabled={creating}>
            {creating ? <ActivityIndicator color="#fff" size="small" /> : <Text style={styles.addBtnText}>＋</Text>}
          </TouchableOpacity>
        </View>
      </View>
      {loading ? (
        <View style={styles.center}><ActivityIndicator size="large" color={colors.primary} /></View>
      ) : (
        <FlatList
          data={folders}
          keyExtractor={(f) => `${f.workspace ?? ''}-${f.id}`}
          renderItem={renderFolder}
          contentContainerStyle={styles.list}
          refreshControl={
            <RefreshControl refreshing={refreshing}
              onRefresh={() => { setRefreshing(true); load({ silent: true }); }} />
          }
          ListEmptyComponent={
            <View style={styles.center}>
              <Text style={styles.empty}>🗂</Text>
              <Text style={styles.emptyText}>{t('folders.empty')}</Text>
            </View>
          }
        />
      )}
      <PromptModal
        visible={renameFolder != null}
        title={t('folders.renameTitle')}
        message={renameFolder?.path ?? renameFolder?.name ?? ''}
        placeholder={t('folders.renamePrompt')}
        defaultValue={renameFolder?.name ?? ''}
        onCancel={() => setRenameFolder(null)}
        onSubmit={doRename}
      />
      <FolderPickerSheet
        visible={moveFolder != null}
        client={client}
        currentFolderId={moveFolder?.parent_id ?? null}
        title={t('folders.move')}
        excludeIds={moveFolder ? collectIds(moveFolder) : []}
        onSelect={doMove}
        onClose={() => setMoveFolder(null)}
      />
      {/* F06: Langdruckmenü als Bottom-Sheet — alle Einträge erreichbar */}
      <Modal visible={menuFolder != null} transparent animationType="fade" onRequestClose={() => setMenuFolder(null)}>
        <TouchableOpacity style={styles.backdrop} activeOpacity={1} onPress={() => setMenuFolder(null)}>
          <View style={[styles.sheet, shadow]}>
            <Text style={styles.sheetTitle} numberOfLines={1}>{menuFolder?.path || menuFolder?.name}</Text>
            <TouchableOpacity style={styles.sheetItem} onPress={() => { const f = menuFolder; setMenuFolder(null); if (f) setRenameFolder(f); }}>
              <Text style={styles.sheetItemText}>✏️ {t('folders.rename')}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.sheetItem} onPress={() => { const f = menuFolder; setMenuFolder(null); if (f) setMoveFolder(f); }}>
              <Text style={styles.sheetItemText}>📁 {t('folders.move')}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.sheetItem} onPress={() => { const f = menuFolder; setMenuFolder(null); if (f) onOpenKanban(f); }}>
              <Text style={styles.sheetItemText}>🗂 {t('folders.openKanban')}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.sheetItem} onPress={() => { const f = menuFolder; setMenuFolder(null); if (f) setIconFolder(f); }}>
              <Text style={styles.sheetItemText}>🖼 {t('folders.setIcon')}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.sheetItem} onPress={() => { const f = menuFolder; setMenuFolder(null); if (f) confirmDeleteFolder(f); }}>
              <Text style={[styles.sheetItemText, { color: colors.danger }]}>🗑 {t('common.delete')}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.sheetItem, styles.sheetItemLast]} onPress={() => setMenuFolder(null)}>
              <Text style={styles.sheetItemText}>✕ {t('common.cancel')}</Text>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      </Modal>
      {/* F06: Icon-Auswahl als Raster im Bottom-Sheet (vorher ebenfalls ein Alert mit 12 Buttons) */}
      <Modal visible={iconFolder != null} transparent animationType="fade" onRequestClose={() => setIconFolder(null)}>
        <TouchableOpacity style={styles.backdrop} activeOpacity={1} onPress={() => setIconFolder(null)}>
          <View style={[styles.sheet, shadow]}>
            <Text style={styles.sheetTitle} numberOfLines={1}>{t('folders.setIcon')} · {iconFolder?.name}</Text>
            <View style={styles.iconGrid}>
              {FOLDER_ICONS.map(([key, emoji]) => (
                <TouchableOpacity key={key} style={styles.iconCell} onPress={() => iconFolder && setIcon(iconFolder, key)}>
                  <Text style={styles.iconCellText}>{emoji}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <TouchableOpacity style={styles.sheetItem} onPress={() => iconFolder && setIcon(iconFolder, '')}>
              <Text style={styles.sheetItemText}>📁 {t('folders.resetIcon')}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.sheetItem, styles.sheetItemLast]} onPress={() => setIconFolder(null)}>
              <Text style={styles.sheetItemText}>✕ {t('common.cancel')}</Text>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      </Modal>
    </SafeAreaView>
  );
}

const getStyles = (colors: Palette, type: ReturnType<typeof typeFor>) => StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg },
  header: { padding: spacing.lg },
  titleRow: { flexDirection: 'row', alignItems: 'center', marginBottom: spacing.lg },
  back: { fontSize: 28, color: colors.text, width: 40 },
  title: { ...type.title, fontSize: 24, flex: 1, textAlign: 'center' },
  newRow: { flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.lg },
  newInput: {
    flex: 1, backgroundColor: colors.surface, borderRadius: radius.pill,
    paddingHorizontal: spacing.lg, paddingVertical: spacing.md, fontSize: 15, color: colors.text,
    ...shadow,
  },
  addBtn: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  addBtnText: { color: '#fff', fontSize: 24, marginTop: -2 },
  list: { padding: spacing.lg, paddingTop: 0 },
  row: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: colors.surface,
    borderRadius: radius.lg, padding: spacing.lg, marginBottom: spacing.sm,
  },
  icon: { fontSize: 20, marginRight: spacing.md },
  nameWrap: { flex: 1 },
  name: { ...type.h2, fontSize: 16 },
  wsLabel: { fontSize: 11, color: colors.textFaint, marginTop: 1 },
  count: { ...type.muted, marginRight: spacing.sm },
  chevron: { color: colors.textFaint, fontSize: 22 },
  center: { alignItems: 'center', paddingVertical: 60 },
  empty: { fontSize: 40, marginBottom: spacing.md },
  emptyText: { ...type.muted },
  // F06: Bottom-Sheets für Langdruckmenü und Icon-Auswahl
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: colors.surface, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, paddingBottom: spacing.xxl },
  sheetTitle: { ...type.h2, fontSize: 16, padding: spacing.lg, borderBottomWidth: 1, borderBottomColor: colors.border },
  sheetItem: { paddingVertical: spacing.md, paddingHorizontal: spacing.xl, borderBottomWidth: 1, borderBottomColor: colors.border },
  sheetItemLast: { borderBottomWidth: 0 },
  sheetItemText: { ...type.body, fontSize: 16, color: colors.text },
  iconGrid: { flexDirection: 'row', flexWrap: 'wrap', padding: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.border },
  iconCell: { width: 52, height: 52, borderRadius: radius.lg, alignItems: 'center', justifyContent: 'center', margin: spacing.xs, backgroundColor: colors.bg },
  iconCellText: { fontSize: 24 },
});
