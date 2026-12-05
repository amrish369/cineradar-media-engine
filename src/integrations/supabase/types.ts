export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      activity_logs: {
        Row: {
          action: string
          admin_email: string | null
          created_at: string
          details: Json | null
          id: number
        }
        ComputedFields: never
        Insert: {
          action: string
          admin_email?: string | null
          created_at?: string
          details?: Json | null
          id?: number
        }
        Update: {
          action?: string
          admin_email?: string | null
          created_at?: string
          details?: Json | null
          id?: number
        }
        Relationships: []
      }
      admin_allowlist: {
        Row: {
          created_at: string
          email: string
          id: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          email: string
          id?: number
        }
        Update: {
          created_at?: string
          email?: string
          id?: number
        }
        Relationships: []
      }
      banned: {
        Row: {
          banned_at: string
          reason: string | null
          telegram_id: number
        }
        ComputedFields: never
        Insert: {
          banned_at?: string
          reason?: string | null
          telegram_id: number
        }
        Update: {
          banned_at?: string
          reason?: string | null
          telegram_id?: number
        }
        Relationships: []
      }
      bot_settings: {
        Row: {
          key: string
          updated_at: string
          value: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          key: string
          updated_at?: string
          value: NonNullable<Json>
        }
        Update: {
          key?: string
          updated_at?: string
          value?: NonNullable<Json>
        }
        Relationships: []
      }
      bot_tokens: {
        Row: {
          bot_username: string | null
          created_at: string
          enabled: boolean
          id: number
          is_active: boolean
          name: string
          notes: string | null
          token: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          bot_username?: string | null
          created_at?: string
          enabled?: boolean
          id?: number
          is_active?: boolean
          name: string
          notes?: string | null
          token: string
          updated_at?: string
        }
        Update: {
          bot_username?: string | null
          created_at?: string
          enabled?: boolean
          id?: number
          is_active?: boolean
          name?: string
          notes?: string | null
          token?: string
          updated_at?: string
        }
        Relationships: []
      }
      broadcast_logs: {
        Row: {
          admin_id: number | null
          blocked: number
          created_at: string
          deleted: number
          failed: number
          id: number
          message: string | null
          success: number
          time_ms: number
          total: number
        }
        ComputedFields: never
        Insert: {
          admin_id?: number | null
          blocked?: number
          created_at?: string
          deleted?: number
          failed?: number
          id?: number
          message?: string | null
          success?: number
          time_ms?: number
          total?: number
        }
        Update: {
          admin_id?: number | null
          blocked?: number
          created_at?: string
          deleted?: number
          failed?: number
          id?: number
          message?: string | null
          success?: number
          time_ms?: number
          total?: number
        }
        Relationships: []
      }
      chat_logs: {
        Row: {
          created_at: string
          id: number
          role: string
          text: string | null
          user_id: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: number
          role: string
          text?: string | null
          user_id: number
        }
        Update: {
          created_at?: string
          id?: number
          role?: string
          text?: string | null
          user_id?: number
        }
        Relationships: []
      }
      convos: {
        Row: {
          admin_id: number
          started_at: string
          target_user_id: number
        }
        ComputedFields: never
        Insert: {
          admin_id: number
          started_at?: string
          target_user_id: number
        }
        Update: {
          admin_id?: number
          started_at?: string
          target_user_id?: number
        }
        Relationships: []
      }
      daily_sent_movies: {
        Row: {
          kind: string
          sent_on: string
          tmdb_id: number
        }
        ComputedFields: never
        Insert: {
          kind: string
          sent_on?: string
          tmdb_id: number
        }
        Update: {
          kind?: string
          sent_on?: string
          tmdb_id?: number
        }
        Relationships: []
      }
      delete_queue: {
        Row: {
          attempts: number
          bot_id: number | null
          chat_id: number
          created_at: string
          delete_at: string
          id: number
          last_error: string | null
          message_id: number
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          bot_id?: number | null
          chat_id: number
          created_at?: string
          delete_at: string
          id?: number
          last_error?: string | null
          message_id: number
        }
        Update: {
          attempts?: number
          bot_id?: number | null
          chat_id?: number
          created_at?: string
          delete_at?: string
          id?: number
          last_error?: string | null
          message_id?: number
        }
        Relationships: []
      }
      group_membership: {
        Row: {
          backup_joined: boolean
          blocked: boolean
          channel_joined: boolean
          last_checked: string | null
          last_error: string | null
          last_invited: string | null
          last_reminded: string | null
          main_joined: boolean
          reminder_count: number
          started: boolean
          telegram_id: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          backup_joined?: boolean
          blocked?: boolean
          channel_joined?: boolean
          last_checked?: string | null
          last_error?: string | null
          last_invited?: string | null
          last_reminded?: string | null
          main_joined?: boolean
          reminder_count?: number
          started?: boolean
          telegram_id: number
          updated_at?: string
        }
        Update: {
          backup_joined?: boolean
          blocked?: boolean
          channel_joined?: boolean
          last_checked?: string | null
          last_error?: string | null
          last_invited?: string | null
          last_reminded?: string | null
          main_joined?: boolean
          reminder_count?: number
          started?: boolean
          telegram_id?: number
          updated_at?: string
        }
        Relationships: []
      }
      movies: {
        Row: {
          audit_status: string | null
          added_by: number | null
          aliases: string[] | null
          auto_indexed: boolean
          backdrop_url: string | null
          created_at: string
          file_id: string
          file_kind: string
          file_size: number | null
          genres: string | null
          id: number
          imdb_id: string | null
          language: string | null
          media_type: string | null
          original_title: string | null
          overview: string | null
          poster_url: string | null
          quality: string | null
          runtime: number | null
          search_text: string | null
          storage_chat_id: number | null
          storage_message_id: number | null
          title: string
          tmdb_id: number | null
          tmdb_verified: boolean | null
          type: string | null
          year: number | null
        }
        ComputedFields: never
        Insert: {
          audit_status?: string | null
          added_by?: number | null
          aliases?: string[] | null
          auto_indexed?: boolean
          backdrop_url?: string | null
          created_at?: string
          file_id: string
          file_kind?: string
          file_size?: number | null
          genres?: string | null
          id?: number
          imdb_id?: string | null
          language?: string | null
          media_type?: string | null
          original_title?: string | null
          overview?: string | null
          poster_url?: string | null
          quality?: string | null
          runtime?: number | null
          search_text?: string | null
          storage_chat_id?: number | null
          storage_message_id?: number | null
          title: string
          tmdb_id?: number | null
          tmdb_verified?: boolean | null
          type?: string | null
          year?: number | null
        }
        Update: {
          audit_status?: string | null
          added_by?: number | null
          aliases?: string[] | null
          auto_indexed?: boolean
          backdrop_url?: string | null
          created_at?: string
          file_id?: string
          file_kind?: string
          file_size?: number | null
          genres?: string | null
          id?: number
          imdb_id?: string | null
          language?: string | null
          media_type?: string | null
          original_title?: string | null
          overview?: string | null
          poster_url?: string | null
          quality?: string | null
          runtime?: number | null
          search_text?: string | null
          storage_chat_id?: number | null
          storage_message_id?: number | null
          title?: string
          tmdb_id?: number | null
          tmdb_verified?: boolean | null
          type?: string | null
          year?: number | null
        }
        Relationships: []
      }
      payload_store: {
        Row: {
          data: NonNullable<Json>
          expires_at: string
          key: string
        }
        ComputedFields: never
        Insert: {
          data: NonNullable<Json>
          expires_at?: string
          key: string
        }
        Update: {
          data?: NonNullable<Json>
          expires_at?: string
          key?: string
        }
        Relationships: []
      }
      pending_join_actions: {
        Row: {
          payload: NonNullable<Json>
          updated_at: string
          user_id: number
        }
        ComputedFields: never
        Insert: {
          payload: NonNullable<Json>
          updated_at?: string
          user_id: number
        }
        Update: {
          payload?: NonNullable<Json>
          updated_at?: string
          user_id?: number
        }
        Relationships: []
      }
      pending_uploads: {
        Row: {
          admin_id: number
          payload: NonNullable<Json>
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          admin_id: number
          payload: NonNullable<Json>
          updated_at?: string
        }
        Update: {
          admin_id?: number
          payload?: NonNullable<Json>
          updated_at?: string
        }
        Relationships: []
      }
      requests: {
        Row: {
          episode: number | null
          kind: string
          season: number | null
          series_key: string | null
          tmdb_id: number | null
          created_at: string
          fulfilled_at: string | null
          id: number
          status: string
          title: string
          user_id: number
          username: string | null
        }
        ComputedFields: never
        Insert: {
          episode?: number | null
          kind?: string
          season?: number | null
          series_key?: string | null
          tmdb_id?: number | null
          created_at?: string
          fulfilled_at?: string | null
          id?: number
          status?: string
          title: string
          user_id: number
          username?: string | null
        }
        Update: {
          episode?: number | null
          kind?: string
          season?: number | null
          series_key?: string | null
          tmdb_id?: number | null
          created_at?: string
          fulfilled_at?: string | null
          id?: number
          status?: string
          title?: string
          user_id?: number
          username?: string | null
        }
        Relationships: []
      }
      tg_users: {
        Row: {
          first_name: string | null
          joined_at: string
          last_seen: string
          message_count: number
          telegram_id: number
          username: string | null
        }
        ComputedFields: never
        Insert: {
          first_name?: string | null
          joined_at?: string
          last_seen?: string
          message_count?: number
          telegram_id: number
          username?: string | null
        }
        Update: {
          first_name?: string | null
          joined_at?: string
          last_seen?: string
          message_count?: number
          telegram_id?: number
          username?: string | null
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      cleanup_old_cached_data: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
