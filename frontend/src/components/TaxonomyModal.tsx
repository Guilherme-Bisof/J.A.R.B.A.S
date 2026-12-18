import { useEffect, useState } from "react";
import { X, Save, Folder, Tag } from "lucide-react";
import { categoriesAPI, tagsAPI } from "../api/client";
import type { CategoryItem, TagItem } from "../types";

interface TaxonomyModalProps {
  onClose: () => void;
  onChanged: () => void;
}

export default function TaxonomyModal({ onClose, onChanged }: TaxonomyModalProps) {
  const [tab, setTab] = useState<"categories" | "tags">("categories");
  const [categories, setCategories] = useState<CategoryItem[]>([]);
  const [tags, setTags] = useState<TagItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [editId, setEditId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editColor, setEditColor] = useState("#8B5CF6");
  const [saving, setSaving] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const [cRes, tRes] = await Promise.all([
        categoriesAPI.getAll(),
        tagsAPI.getAll(),
      ]);
      setCategories(cRes.data);
      setTags(tRes.data);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const startEdit = (item: CategoryItem | TagItem) => {
    setEditId(item.id);
    setEditName(item.name);
    setEditColor(item.color);
  };

  const saveEdit = async () => {
    if (!editId || !editName.trim()) return;
    setSaving(true);
    try {
      if (tab === "categories") {
        await categoriesAPI.update(editId, {
          name: editName.trim().toLowerCase(),
          color: editColor,
        });
      } else {
        await tagsAPI.update(editId, {
          name: editName.trim().toLowerCase(),
          color: editColor,
        });
      }
      setEditId(null);
      await load();
      onChanged();
    } catch (err: any) {
      alert(err.response?.data?.detail || "Erro ao atualizar item.");
    } finally {
      setSaving(false);
    }
  };

  const items = tab === "categories" ? categories : tags;

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
      <div className="bg-j-card border border-j-border rounded-xl w-full max-w-lg max-h-[80vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-j-border">
          <h2 className="text-sm font-bold text-white">Gerenciar Categorias e Tags</h2>
          <button onClick={onClose} className="text-j-muted hover:text-j-text">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex border-b border-j-border px-5 pt-2 gap-2">
          <button
            onClick={() => { setTab("categories"); setEditId(null); }}
            className={`flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition-colors ${
              tab === "categories"
                ? "border-j-amber text-j-amber"
                : "border-transparent text-j-muted hover:text-j-text"
            }`}
          >
            <Folder className="w-3.5 h-3.5" /> Categorias ({categories.length})
          </button>
          <button
            onClick={() => { setTab("tags"); setEditId(null); }}
            className={`flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition-colors ${
              tab === "tags"
                ? "border-j-violet text-j-violet"
                : "border-transparent text-j-muted hover:text-j-text"
            }`}
          >
            <Tag className="w-3.5 h-3.5" /> Tags ({tags.length})
          </button>
        </div>

        {/* List */}
        <div className="flex-1 overflow-y-auto p-5 space-y-2">
          {loading ? (
            <p className="text-xs text-j-muted">Carregando...</p>
          ) : items.length === 0 ? (
            <p className="text-xs text-j-muted italic">
              Nenhum registro encontrado nesta aba.
            </p>
          ) : (
            items.map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between gap-2 bg-j-hover border border-j-border rounded-lg px-3 py-2"
              >
                {editId === item.id ? (
                  <div className="flex items-center gap-2 flex-1">
                    <input
                      type="color"
                      value={editColor}
                      onChange={(e) => setEditColor(e.target.value)}
                      className="w-6 h-6 bg-transparent border-0 cursor-pointer"
                    />
                    <input
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      className="flex-1 bg-j-card border border-j-border rounded px-2 py-1 text-xs text-white outline-none"
                    />
                    <button
                      onClick={saveEdit}
                      disabled={saving}
                      className="flex items-center gap-1 px-2.5 py-1 rounded bg-j-emerald/15 text-j-emerald text-xs border border-j-emerald/30"
                    >
                      <Save className="w-3 h-3" /> Salvar
                    </button>
                    <button
                      onClick={() => setEditId(null)}
                      className="text-xs text-j-muted hover:text-j-text px-1.5"
                    >
                      Cancelar
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="w-3 h-3 rounded-full flex-shrink-0"
                        style={{ backgroundColor: item.color }}
                      />
                      <span className="text-xs text-white font-medium truncate">
                        {tab === "tags" ? `#${item.name}` : item.name}
                      </span>
                      <span className="text-[10px] text-j-muted bg-j-card px-1.5 py-0.5 rounded">
                        {item.count} {item.count === 1 ? "item" : "itens"}
                      </span>
                    </div>
                    <button
                      onClick={() => startEdit(item)}
                      className="text-xs text-j-muted hover:text-j-text px-2 py-1 rounded hover:bg-j-card transition-colors"
                    >
                      Editar
                    </button>
                  </>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
