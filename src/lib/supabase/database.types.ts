/**
 * Generated from the live Supabase project.
 *
 * Regenerate after any schema change (project ref is the subdomain in
 * NEXT_PUBLIC_SUPABASE_URL):
 *   npx supabase gen types typescript --project-id <project-ref> \
 *     > src/lib/supabase/database.types.ts
 *
 * Note `embedding: string` — PostgREST represents pgvector values as their text
 * form (`"[0.1,0.2,...]"`), which is why the store serializes embeddings with
 * JSON.stringify rather than passing a raw number[].
 */

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type Database = {
  __InternalSupabase: {
    PostgrestVersion: "14.15";
  };
  public: {
    Tables: {
      demo_document_embeddings: {
        Row: {
          chunk_index: number;
          content: string;
          created_at: string;
          embedding: string;
          guest_id: string;
          id: string;
          metadata: Json;
          source_type: string;
        };
        Insert: {
          chunk_index?: number;
          content: string;
          created_at?: string;
          embedding: string;
          guest_id: string;
          id?: string;
          metadata?: Json;
          source_type?: string;
        };
        Update: {
          chunk_index?: number;
          content?: string;
          created_at?: string;
          embedding?: string;
          guest_id?: string;
          id?: string;
          metadata?: Json;
          source_type?: string;
        };
        Relationships: [];
      };
      demo_reminders: {
        Row: {
          calendar_event_id: string | null;
          calendar_html_link: string | null;
          calendar_provider: string | null;
          created_at: string;
          duration_minutes: number;
          guest_id: string;
          id: string;
          notes: string | null;
          person: string | null;
          scheduled_for: string;
          status: string;
          topic: string;
          updated_at: string;
        };
        Insert: {
          calendar_event_id?: string | null;
          calendar_html_link?: string | null;
          calendar_provider?: string | null;
          created_at?: string;
          duration_minutes?: number;
          guest_id: string;
          id?: string;
          notes?: string | null;
          person?: string | null;
          scheduled_for: string;
          status?: string;
          topic: string;
          updated_at?: string;
        };
        Update: {
          calendar_event_id?: string | null;
          calendar_html_link?: string | null;
          calendar_provider?: string | null;
          created_at?: string;
          duration_minutes?: number;
          guest_id?: string;
          id?: string;
          notes?: string | null;
          person?: string | null;
          scheduled_for?: string;
          status?: string;
          topic?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      document_embeddings: {
        Row: {
          chunk_index: number;
          content: string;
          created_at: string;
          embedding: string;
          id: string;
          metadata: Json;
          source_type: string;
          user_id: string;
        };
        Insert: {
          chunk_index?: number;
          content: string;
          created_at?: string;
          embedding: string;
          id?: string;
          metadata?: Json;
          source_type?: string;
          user_id: string;
        };
        Update: {
          chunk_index?: number;
          content?: string;
          created_at?: string;
          embedding?: string;
          id?: string;
          metadata?: Json;
          source_type?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      reminders: {
        Row: {
          calendar_event_id: string | null;
          calendar_html_link: string | null;
          calendar_provider: string | null;
          created_at: string;
          duration_minutes: number;
          id: string;
          notes: string | null;
          notified_at: string | null;
          person: string | null;
          scheduled_for: string;
          status: string;
          topic: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          calendar_event_id?: string | null;
          calendar_html_link?: string | null;
          calendar_provider?: string | null;
          created_at?: string;
          duration_minutes?: number;
          id?: string;
          notes?: string | null;
          notified_at?: string | null;
          person?: string | null;
          scheduled_for: string;
          status?: string;
          topic: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          calendar_event_id?: string | null;
          calendar_html_link?: string | null;
          calendar_provider?: string | null;
          created_at?: string;
          duration_minutes?: number;
          id?: string;
          notes?: string | null;
          notified_at?: string | null;
          person?: string | null;
          scheduled_for?: string;
          status?: string;
          topic?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      user_integrations: {
        Row: {
          access_token: string | null;
          calendar_id: string;
          created_at: string;
          provider: string;
          refresh_token: string | null;
          scope: string | null;
          token_expires_at: string | null;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          access_token?: string | null;
          calendar_id?: string;
          created_at?: string;
          provider?: string;
          refresh_token?: string | null;
          scope?: string | null;
          token_expires_at?: string | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          access_token?: string | null;
          calendar_id?: string;
          created_at?: string;
          provider?: string;
          refresh_token?: string | null;
          scope?: string | null;
          token_expires_at?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      match_demo_documents: {
        Args: {
          match_count?: number;
          p_guest_id: string;
          query_embedding: string;
          similarity_threshold?: number;
        };
        Returns: {
          content: string;
          created_at: string;
          id: string;
          metadata: Json;
          similarity: number;
          source_type: string;
        }[];
      };
      match_documents: {
        Args: {
          match_count?: number;
          query_embedding: string;
          similarity_threshold?: number;
        };
        Returns: {
          content: string;
          created_at: string;
          id: string;
          metadata: Json;
          similarity: number;
          source_type: string;
        }[];
      };
      prune_demo_data: {
        Args: { older_than?: string };
        Returns: {
          embeddings_deleted: number;
          reminders_deleted: number;
        }[];
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};
