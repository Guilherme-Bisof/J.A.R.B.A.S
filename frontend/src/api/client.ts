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
} from "../types";

const http = axios.create({
  baseURL: "/api",
  headers: { "Content-Type": "application/json" },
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
  getChunks: (id: string) =>
    http.get<DocumentChunksResponse>(`/documents/${id}/chunks`),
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