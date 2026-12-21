export interface Conversation {
  id: string;
  title: string;
  project_id?: string | null;
  created_at: string;
  updated_at: string;
}

export interface MessageSource {
  id: string;
  title: string;
  item_type: string;
  via: "direct" | "semantic" | "hybrid" | "graph";
  link_type?: string;
  page_number?: number | null;
}

export interface Message {
  id: string;
  conversation_id: string;
  role: "user" | "assistant" | "system";
  content: string;
  sources?: MessageSource[];
  created_at: string;
}

export interface Note {
  id: string;
  title: string;
  content: string;
  tags: string;
  category: string;
  created_at: string;
  updated_at: string;
}

export interface Memory {
  id: string;
  title: string;
  content: string; 
  category: string;
  tags: string;
  importance: number;
  project_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface Project {
  id: string;
  name: string;
  description: string;
  status: string;
  repo_path?: string | null;
  created_at: string;
  updated_at?: string;
}

export interface ProjectWorkspace {
  project: Project;
  counts: {
    total: number;
    note: number;
    memory: number;
    document: number;
    fact: number;
    conversations: number;
  };
  items: Knowledge[];
  conversations: Conversation[];
}

export interface Knowledge {
  id: string;
  title: string;
  category: string;
  content: string;
  source: string;
  tags: string;
  item_type: string;
  importance: number;
  project_id: string | null;
  created_at: string;
  updated_at: string;
  snippet?: string | null;
}

export interface CategoryItem {
  id: string;
  name: string;
  color: string;
  count: number;
  created_at: string;
}

export interface TagItem {
  id: string;
  name: string;
  color: string;
  count: number;
  created_at: string;
}

export interface GraphNode {
  id: string;
  title: string;
  item_type: string;
  category: string;
  importance: number;
  degree: number;
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  link_type: string;
}

export interface GraphData {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface DocumentChunkItem {
  id: string;
  chunk_index: number;
  page_number: number | null;
  content: string;
  char_count: number;
}

export interface DocumentChunksResponse {
  item_id: string;
  title: string;
  extension: string;
  source: string;
  file_exists?: boolean;
  indexing_status?: "indexing" | "ready" | string;
  total_pages: number;
  total_chunks: number;
  filtered_chunks?: number;
  offset?: number;
  limit?: number;
  has_more?: boolean;
  chunks: DocumentChunkItem[];
}

export interface KnowledgeLink {
  id: string;
  from_id: string;
  to_id: string;
  link_type: string;
  created_at: string;
  linked_title: string;
  linked_type: string;
}

export interface LearningSuggestion {
  id: string;
  title: string;
  content: string;
  suggested_type: string;
  category_name: string;
  tags: string;
  confidence: number;
  source_type: string;
  source_id: string | null;
  project_id: string | null;
  duplicate_of_id: string | null;
  duplicate_of_title: string | null;
  status: "pending" | "approved" | "merged" | "rejected";
  created_knowledge_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface InboxResponse {
  counts: {
    pending: number;
    approved: number;
    merged: number;
    rejected: number;
  };
  items: LearningSuggestion[];
}
