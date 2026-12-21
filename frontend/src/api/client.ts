import axios from "axios";
import type {
  Conversation,
  Message,
  Note,
  Memory,
  Project,
  ProjectWorkspace,
  Knowledge,
  CategoryItem,
  TagItem,
  GraphData,
  DocumentChunksResponse,
  InboxResponse,
  LearningSuggestion,
} from "../types";

const http = axios.create({
  baseURL: "/api",
  headers: { "Content-Type": "application/json" },
});

// Injeta automaticamente X-Jarbas-Token salvo no dispositivo mobile (PWA)
http.interceptors.request.use((config) => {
  try {
    const token = localStorage.getItem("jarbas_pair_token");
    if (token) {
      config.headers["X-Jarbas-Token"] = token;
    }
  } catch {}
  return config;
});

export const vaultAPI = {
  getAll: (params?: any) => http.get<any[]>("/vault/", { params }),
  getGraph: () => http.get<GraphData>("/vault/graph"),
  search: (params: {
    q?: string;
    item_type?: string;
    category?: string;
    tag?: string;
    project_id?: string;
    limit?: number;
  }) => http.get<Knowledge[]>("/vault/search", { params }),
  getOne: (id: string) => http.get<any>(`/vault/${id}`),
  create: (data: any) => http.post<any>("/vault/", data),
  update: (id: string, data: any) => http.patch<any>(`/vault/${id}`, data),
  delete: (id: string) => http.delete(`/vault/${id}`),
};

export const categoriesAPI = {
  getAll: () => http.get<CategoryItem[]>("/categories/"),
  update: (id: string, data: { name?: string; color?: string }) =>
    http.put<CategoryItem>(`/categories/${id}`, data),
};

export const tagsAPI = {
  getAll: () => http.get<TagItem[]>("/tags/"),
  update: (id: string, data: { name?: string; color?: string }) =>
    http.put<TagItem>(`/tags/${id}`, data),
};

export const linksAPI = {
  getLinks: (itemId: string) => http.get<any[]>(`/vault/${itemId}/links`),
  create: (data: { from_id: string; to_id: string; link_type?: string }) =>
    http.post<any>("/vault/links", data),
  delete: (linkId: string) => http.delete(`/vault/links/${linkId}`),
};

export const documentsAPI = {
  upload: (file: File, category?: string, tags?: string) => {
    const formData = new FormData();
    formData.append("file", file);
    formData.append("category", category || "general");
    formData.append("tags", tags || "");
    return http.post<any>("/documents/upload", formData, {
      headers: { "Content-Type": "multipart/form-data" },
    });
  },
  list: () => http.get<any[]>("/documents/list"),
  getChunks: (id: string, params?: { offset?: number; limit?: number; q?: string }) =>
    http.get<DocumentChunksResponse>(`/documents/${id}/chunks`, { params }),
  fileUrl: (id: string) => `/api/documents/${id}/file`,
  delete: (id: string) => http.delete(`/documents/${id}`),
};

export const intelligenceAPI = {
  process: (itemId: string) => http.post<any>(`/intelligence/process/${itemId}`),
  analyze: (itemId: string, question: string) => http.post<{answer: string}>(`/intelligence/analyze/${itemId}`, { question }),
  runGlobalRelationships: () => http.post<{message: string, new_connections: number}>(`/intelligence/relationships/global`),
  reindexEmbeddings: () =>
    http.post<{ message: string; total_items: number; indexed_items: number; total_vectors: number }>(
      `/intelligence/embeddings/reindex`,
    ),
};

export const learningAPI = {
  getInbox: (status: string = "pending") =>
    http.get<InboxResponse>("/learning/inbox", { params: { status } }),
  analyzeConversation: (conversationId: string) =>
    http.post<{ created_count: number; items: LearningSuggestion[] }>(
      `/learning/analyze/conversation/${conversationId}`,
    ),
  detectPatterns: () =>
    http.post<{ created_count: number; items: LearningSuggestion[] }>(
      "/learning/detect-patterns",
    ),
  approve: (
    id: string,
    overrides?: Partial<{
      title: string;
      content: string;
      suggested_type: string;
      category_name: string;
      tags: string;
    }>,
  ) => http.post(`/learning/inbox/${id}/approve`, overrides || {}),
  merge: (id: string, target_id?: string, additional_content?: string) =>
    http.post(`/learning/inbox/${id}/merge`, { target_id, additional_content }),
  reject: (id: string) => http.post(`/learning/inbox/${id}/reject`),
  remove: (id: string) => http.delete(`/learning/inbox/${id}`),
};

export const desktopAPI = {
  getMetrics: () => http.get<any>("/desktop/metrics"),
  getSecurity: () => http.get<any>("/desktop/security"),
  setKillSwitch: (active: boolean) =>
    http.post<{ kill_switch: boolean }>("/desktop/security/kill-switch", { active }),
  addPath: (path: string, label?: string) =>
    http.post("/desktop/security/paths", { path, label: label || "" }),
  removePath: (id: string) => http.delete(`/desktop/security/paths/${id}`),
  addApp: (data: { alias: string; display_name: string; command: string; risk_level?: number }) =>
    http.post("/desktop/security/apps", data),
  removeApp: (id: string) => http.delete(`/desktop/security/apps/${id}`),
  openApp: (alias: string) => http.post("/desktop/action/open-app", { alias }),
  listDir: (path: string) => http.post("/desktop/action/list-dir", { path }),
  openPath: (path: string) => http.post("/desktop/action/open-path", { path }),
  browserSearch: (query: string) => http.post("/desktop/action/browser-search", { query }),
  screenshot: () => http.post<{ filename: string; width: number; height: number; url: string }>("/desktop/action/screenshot"),
  getAudit: (limit = 50) => http.get<any[]>("/desktop/audit", { params: { limit } }),
};

export const codeAPI = {
  linkRepo: (projectId: string, repo_path: string) =>
    http.post(`/code/projects/${projectId}/link-repo`, { repo_path }),
  scan: (projectId: string, save_map_to_vault = true) =>
    http.post<any>(`/code/projects/${projectId}/scan`, { save_map_to_vault }),
  searchSymbols: (projectId: string, q = "", kind = "all") =>
    http.get<any>(`/code/projects/${projectId}/symbols`, { params: { q, kind } }),
  getGit: (projectId: string) => http.get<any>(`/code/projects/${projectId}/git`),
  suggestCommit: (projectId: string) =>
    http.post<{ suggestion: string; changed_count: number; source: string }>(
      `/code/projects/${projectId}/git/suggest-commit`,
    ),
};

export const automationAPI = {
  listDevices: () => http.get<any[]>("/automation/devices"),
  createDevice: (data: {
    name: string;
    device_type: string;
    protocol: string;
    address: string;
    room: string;
    risk_level?: number;
  }) => http.post("/automation/devices", data),
  deleteDevice: (id: string) => http.delete(`/automation/devices/${id}`),
  commandDevice: (id: string, action: string, payload = "") =>
    http.post(`/automation/devices/${id}/command`, { action, payload }),
  sendWol: (mac: string, broadcast = "255.255.255.255") =>
    http.post("/automation/wol", { mac, broadcast }),
  listRoutines: () => http.get<any[]>("/automation/routines"),
  createRoutine: (data: {
    name: string;
    description?: string;
    trigger_time?: string | null;
    steps: { device_id: string; action: string; payload?: string }[];
  }) => http.post("/automation/routines", data),
  deleteRoutine: (id: string) => http.delete(`/automation/routines/${id}`),
  runRoutine: (id: string) => http.post(`/automation/routines/${id}/run`),
};

export const mobileAPI = {
  getPairing: () => http.get<any>("/mobile/pairing"),
  rotateToken: () => http.post<{ token: string; pairing_url: string }>("/mobile/pairing/rotate-token"),
  verifyToken: (token: string) => http.post<{ authenticated: boolean }>("/mobile/verify", { token }),
  getSyncBundle: () => http.get<any>("/mobile/sync-bundle"),
};

export const agentsAPI = {
  list: () => http.get<any[]>("/agents/"),
  run: (agentId: string, data: { prompt: string; project_id?: string | null; save_to_inbox?: boolean }) =>
    http.post<any>(`/agents/${agentId}/run`, data),
  listSchedules: () => http.get<any[]>("/agents/schedules"),
  createSchedule: (data: {
    name: string;
    task_type: string;
    agent_id?: string | null;
    payload?: string;
    schedule_time?: string | null;
    interval_minutes?: number | null;
  }) => http.post("/agents/schedules", data),
  toggleSchedule: (id: string) => http.patch(`/agents/schedules/${id}/toggle`),
  deleteSchedule: (id: string) => http.delete(`/agents/schedules/${id}`),
  runScheduleNow: (id: string) => http.post(`/agents/schedules/${id}/run`),
};

export const ecosystemAPI = {
  listCanvases: () => http.get<any[]>("/ecosystem/canvases"),
  createCanvas: (data: { name: string; description?: string; nodes?: any[]; edges?: any[] }) =>
    http.post<any>("/ecosystem/canvases", data),
  updateCanvas: (id: string, data: { name?: string; description?: string; nodes?: any[]; edges?: any[] }) =>
    http.put<any>(`/ecosystem/canvases/${id}`, data),
  deleteCanvas: (id: string) => http.delete(`/ecosystem/canvases/${id}`),
  listTemplates: () => http.get<any[]>("/ecosystem/templates"),
  createTemplate: (data: {
    name: string;
    category: string;
    item_type: string;
    default_tags: string;
    content: string;
  }) => http.post("/ecosystem/templates", data),
  deleteTemplate: (id: string) => http.delete(`/ecosystem/templates/${id}`),
  applyTemplate: (id: string, title: string, extra_tags = "") =>
    http.post(`/ecosystem/templates/${id}/apply`, { title, extra_tags }),
  exportJson: () => http.get<any>("/ecosystem/export/json"),
  exportObsidian: (target_dir: string) =>
    http.post<{ exported_count: number; target_dir: string }>("/ecosystem/export/obsidian", { target_dir }),
};

export const chatAPI = {
  getConversations: (project_id?: string) =>
    http.get<Conversation[]>("/chat/conversations", {
      params: project_id ? { project_id } : undefined,
    }),

  createConversation: (title = "New Conversation", project_id?: string | null) =>
    http.post<Conversation>("/chat/conversations", {
      title,
      project_id: project_id || null,
    }),

  deleteConversation: (id: string) => http.delete(`/chat/conversations/${id}`),

  getMessages: (convId: string) =>
    http.get<Message[]>(`/chat/conversations/${convId}/messages`),

  send: (conversation_id: string, content: string) =>
    http.post<{ user_message: Message; assistant_message: Message }>(
      "/chat/send",
      { conversation_id, content },
    ),
};

export const notesAPI = {
  getAll: (params?: { category?: string; tag?: string }) =>
    vaultAPI.getAll({ ...params, item_type: "note" }),

  create: (data: {
    title: string;
    content?: string;
    tags?: string;
    category?: string;
  }) => vaultAPI.create({ ...data, item_type: "note" }),

  update: (
    id: string,
    data: Partial<Pick<Note, "title" | "content" | "tags" | "category">>,
  ) => vaultAPI.update(id, data),

  delete: (id: string) => vaultAPI.delete(id),
};

export const memoryAPI = {
  getAll: (category?: string) =>
    vaultAPI.getAll({ item_type: "memory", category: category && category !== "all" ? category : undefined }),

  create: (data: {
    title: string;
    content: string;
    category?: string;
    tags?: string;
    importance?: number;
    project_id?: string | null;
  }) => vaultAPI.create({ ...data, item_type: "memory" }),

  update: (
    id: string,
    data: Partial<
      Pick<
        Memory,
        "title" | "content" | "category" | "tags" | "importance" | "project_id"
      >
    >,
  ) => vaultAPI.update(id, data),

  delete: (id: string) => vaultAPI.delete(id),
};

export const projectsAPI = {
  getAll: () => http.get<Project[]>("/projects/"),
  getWorkspace: (id: string) =>
    http.get<ProjectWorkspace>(`/projects/${id}/workspace`),

  create: (data: { name: string; description?: string; status?: string }) =>
    http.post<Project>("/projects/", data),

  update: (
    id: string,
    data: Partial<Pick<Project, "name" | "description" | "status">>,
  ) => http.patch<Project>(`/projects/${id}`, data),

  delete: (id: string) => http.delete(`/projects/${id}`),
};

export const knowledgeAPI = {
  getAll: () => vaultAPI.getAll({ item_type: "document" }),

  create: (data: {
    title: string;
    content?: string;
    category?: string;
    source?: string;
    tags?: string;
    project_id?: string | null;
  }) => vaultAPI.create({ ...data, item_type: "document" }),

  update: (
    id: string,
    data: Partial<Omit<Knowledge, "id" | "created_at" | "updated_at">>,
  ) => vaultAPI.update(id, data),

  delete: (id: string) => vaultAPI.delete(id),
};