export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5";
  };
  public: {
    Tables: {
      activity_logs: {
        Row: {
          action: string;
          admin_email: string | null;
          created_at: string;
          details: Json | null;
          id: number;
        };
        ComputedFields: never;
        Insert: {
          action: string;
          admin_email?: string | null;
          created_at?: string;
          details?: Json | null;
          id?: number;
        };
        Update: {
          action?: string;
          admin_email?: string | null;
          created_at?: string;
          details?: Json | null;
          id?: number;
        };
        Relationships: [];
      };
      admin_allowlist: {
        Row: {
          created_at: string;
          email: string;
          id: number;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          email: string;
          id?: number;
        };
        Update: {
          created_at?: string;
          email?: string;
          id?: number;
        };
        Relationships: [];
      };
      banned: {
        Row: {
          banned_at: string;
          reason: string | null;
          telegram_id: number;
        };
        ComputedFields: never;
        Insert: {
          banned_at?: string;
          reason?: string | null;
          telegram_id: number;
        };
        Update: {
          banned_at?: string;
          reason?: string | null;
          telegram_id?: number;
        };
        Relationships: [];
      };
      bot_referrals: {
        Row: {
          created_at: string;
          referred_id: number;
          referrer_id: number;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          referred_id: number;
          referrer_id: number;
        };
        Update: {
          created_at?: string;
          referred_id?: number;
          referrer_id?: number;
        };
        Relationships: [];
      };
      bot_settings: {
        Row: {
          key: string;
          updated_at: string;
          value: NonNullable<Json>;
        };
        ComputedFields: never;
        Insert: {
          key: string;
          updated_at?: string;
          value: NonNullable<Json>;
        };
        Update: {
          key?: string;
          updated_at?: string;
          value?: NonNullable<Json>;
        };
        Relationships: [];
      };
      bot_subscribers: {
        Row: {
          bot_id: number;
          first_seen: string;
          last_seen: string;
          source: string;
          status: string;
          telegram_id: number;
        };
        ComputedFields: never;
        Insert: {
          bot_id: number;
          first_seen?: string;
          last_seen?: string;
          source?: string;
          status?: string;
          telegram_id: number;
        };
        Update: {
          bot_id?: number;
          first_seen?: string;
          last_seen?: string;
          source?: string;
          status?: string;
          telegram_id?: number;
        };
        Relationships: [
          {
            foreignKeyName: "bot_subscribers_bot_id_fkey";
            columns: ["bot_id"];
            isOneToOne: false;
            referencedRelation: "bot_tokens";
            referencedColumns: ["id"];
          },
        ];
      };
      bot_tokens: {
        Row: {
          bot_username: string | null;
          created_at: string;
          enabled: boolean;
          id: number;
          is_active: boolean;
          name: string;
          notes: string | null;
          token: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          bot_username?: string | null;
          created_at?: string;
          enabled?: boolean;
          id?: number;
          is_active?: boolean;
          name: string;
          notes?: string | null;
          token: string;
          updated_at?: string;
        };
        Update: {
          bot_username?: string | null;
          created_at?: string;
          enabled?: boolean;
          id?: number;
          is_active?: boolean;
          name?: string;
          notes?: string | null;
          token?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      broadcast_job_bots: {
        Row: {
          blocked: number;
          bot_id: number;
          bot_username: string | null;
          cursor: number;
          deleted: number;
          failed: number;
          finished_at: string | null;
          id: number;
          job_id: number;
          last_error: string | null;
          lock_until: string;
          processed: number;
          rate_limited: number;
          started_at: string;
          status: string;
          success: number;
          total: number;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          blocked?: number;
          bot_id: number;
          bot_username?: string | null;
          cursor?: number;
          deleted?: number;
          failed?: number;
          finished_at?: string | null;
          id?: number;
          job_id: number;
          last_error?: string | null;
          lock_until?: string;
          processed?: number;
          rate_limited?: number;
          started_at?: string;
          status?: string;
          success?: number;
          total?: number;
          updated_at?: string;
        };
        Update: {
          blocked?: number;
          bot_id?: number;
          bot_username?: string | null;
          cursor?: number;
          deleted?: number;
          failed?: number;
          finished_at?: string | null;
          id?: number;
          job_id?: number;
          last_error?: string | null;
          lock_until?: string;
          processed?: number;
          rate_limited?: number;
          started_at?: string;
          status?: string;
          success?: number;
          total?: number;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "broadcast_job_bots_bot_id_fkey";
            columns: ["bot_id"];
            isOneToOne: false;
            referencedRelation: "bot_tokens";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "broadcast_job_bots_job_id_fkey";
            columns: ["job_id"];
            isOneToOne: false;
            referencedRelation: "broadcast_jobs";
            referencedColumns: ["id"];
          },
        ];
      };
      broadcast_jobs: {
        Row: {
          admin_email: string | null;
          admin_id: number | null;
          blocked: number;
          cursor: number;
          deleted: number;
          failed: number;
          finished_at: string | null;
          id: number;
          last_error: string | null;
          lock_until: string;
          notify_bot_id: number | null;
          notify_chat_id: number | null;
          parse_mode: string;
          photo_url: string | null;
          processed: number;
          started_at: string;
          status: string;
          success: number;
          text: string;
          total: number;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          admin_email?: string | null;
          admin_id?: number | null;
          blocked?: number;
          cursor?: number;
          deleted?: number;
          failed?: number;
          finished_at?: string | null;
          id?: number;
          last_error?: string | null;
          lock_until?: string;
          notify_bot_id?: number | null;
          notify_chat_id?: number | null;
          parse_mode?: string;
          photo_url?: string | null;
          processed?: number;
          started_at?: string;
          status?: string;
          success?: number;
          text: string;
          total?: number;
          updated_at?: string;
        };
        Update: {
          admin_email?: string | null;
          admin_id?: number | null;
          blocked?: number;
          cursor?: number;
          deleted?: number;
          failed?: number;
          finished_at?: string | null;
          id?: number;
          last_error?: string | null;
          lock_until?: string;
          notify_bot_id?: number | null;
          notify_chat_id?: number | null;
          parse_mode?: string;
          photo_url?: string | null;
          processed?: number;
          started_at?: string;
          status?: string;
          success?: number;
          text?: string;
          total?: number;
          updated_at?: string;
        };
        Relationships: [];
      };
      broadcast_logs: {
        Row: {
          admin_id: number | null;
          blocked: number;
          created_at: string;
          deleted: number;
          failed: number;
          id: number;
          message: string | null;
          success: number;
          time_ms: number;
          total: number;
        };
        ComputedFields: never;
        Insert: {
          admin_id?: number | null;
          blocked?: number;
          created_at?: string;
          deleted?: number;
          failed?: number;
          id?: number;
          message?: string | null;
          success?: number;
          time_ms?: number;
          total?: number;
        };
        Update: {
          admin_id?: number | null;
          blocked?: number;
          created_at?: string;
          deleted?: number;
          failed?: number;
          id?: number;
          message?: string | null;
          success?: number;
          time_ms?: number;
          total?: number;
        };
        Relationships: [];
      };
      chat_logs: {
        Row: {
          created_at: string;
          id: number;
          role: string;
          text: string | null;
          user_id: number;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: number;
          role: string;
          text?: string | null;
          user_id: number;
        };
        Update: {
          created_at?: string;
          id?: number;
          role?: string;
          text?: string | null;
          user_id?: number;
        };
        Relationships: [];
      };
      convos: {
        Row: {
          admin_id: number;
          started_at: string;
          target_user_id: number;
        };
        ComputedFields: never;
        Insert: {
          admin_id: number;
          started_at?: string;
          target_user_id: number;
        };
        Update: {
          admin_id?: number;
          started_at?: string;
          target_user_id?: number;
        };
        Relationships: [];
      };
      daily_counters: {
        Row: {
          day: string;
          metric: string;
          value: number;
        };
        ComputedFields: never;
        Insert: {
          day: string;
          metric: string;
          value?: number;
        };
        Update: {
          day?: string;
          metric?: string;
          value?: number;
        };
        Relationships: [];
      };
      daily_sent_movies: {
        Row: {
          kind: string;
          sent_on: string;
          tmdb_id: number;
        };
        ComputedFields: never;
        Insert: {
          kind: string;
          sent_on?: string;
          tmdb_id: number;
        };
        Update: {
          kind?: string;
          sent_on?: string;
          tmdb_id?: number;
        };
        Relationships: [];
      };
      delete_queue: {
        Row: {
          attempts: number;
          bot_id: number | null;
          chat_id: number;
          created_at: string;
          delete_at: string;
          id: number;
          last_error: string | null;
          message_id: number;
        };
        ComputedFields: never;
        Insert: {
          attempts?: number;
          bot_id?: number | null;
          chat_id: number;
          created_at?: string;
          delete_at: string;
          id?: number;
          last_error?: string | null;
          message_id: number;
        };
        Update: {
          attempts?: number;
          bot_id?: number | null;
          chat_id?: number;
          created_at?: string;
          delete_at?: string;
          id?: number;
          last_error?: string | null;
          message_id?: number;
        };
        Relationships: [];
      };
      download_logs: {
        Row: {
          created_at: string;
          id: number;
          media_type: string | null;
          movie_id: number | null;
          title: string;
          title_key: string;
          user_id: number;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: number;
          media_type?: string | null;
          movie_id?: number | null;
          title: string;
          title_key: string;
          user_id: number;
        };
        Update: {
          created_at?: string;
          id?: number;
          media_type?: string | null;
          movie_id?: number | null;
          title?: string;
          title_key?: string;
          user_id?: number;
        };
        Relationships: [];
      };
      group_membership: {
        Row: {
          backup_joined: boolean;
          blocked: boolean;
          channel_joined: boolean;
          last_checked: string | null;
          last_error: string | null;
          last_invited: string | null;
          last_reminded: string | null;
          main_joined: boolean;
          reminder_count: number;
          started: boolean;
          telegram_id: number;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          backup_joined?: boolean;
          blocked?: boolean;
          channel_joined?: boolean;
          last_checked?: string | null;
          last_error?: string | null;
          last_invited?: string | null;
          last_reminded?: string | null;
          main_joined?: boolean;
          reminder_count?: number;
          started?: boolean;
          telegram_id: number;
          updated_at?: string;
        };
        Update: {
          backup_joined?: boolean;
          blocked?: boolean;
          channel_joined?: boolean;
          last_checked?: string | null;
          last_error?: string | null;
          last_invited?: string | null;
          last_reminded?: string | null;
          main_joined?: boolean;
          reminder_count?: number;
          started?: boolean;
          telegram_id?: number;
          updated_at?: string;
        };
        Relationships: [];
      };
      movie_backups: {
        Row: {
          action: string;
          batch_id: string;
          created_at: string;
          created_by: string | null;
          id: number;
          movie_id: number;
          restored_at: string | null;
          row_data: NonNullable<Json>;
        };
        ComputedFields: never;
        Insert: {
          action: string;
          batch_id: string;
          created_at?: string;
          created_by?: string | null;
          id?: number;
          movie_id: number;
          restored_at?: string | null;
          row_data: NonNullable<Json>;
        };
        Update: {
          action?: string;
          batch_id?: string;
          created_at?: string;
          created_by?: string | null;
          id?: number;
          movie_id?: number;
          restored_at?: string | null;
          row_data?: NonNullable<Json>;
        };
        Relationships: [];
      };
      movies: {
        Row: {
          added_by: number | null;
          aliases: string[] | null;
          audit_status: string | null;
          auto_indexed: boolean;
          backdrop_url: string | null;
          created_at: string;
          file_id: string;
          file_kind: string;
          file_size: number | null;
          genres: string | null;
          id: number;
          imdb_id: string | null;
          language: string | null;
          media_type: string | null;
          original_title: string | null;
          overview: string | null;
          poster_url: string | null;
          quality: string | null;
          runtime: number | null;
          search_text: string | null;
          storage_chat_id: number | null;
          storage_message_id: number | null;
          title: string;
          tmdb_id: number | null;
          tmdb_verified: boolean | null;
          type: string | null;
          year: number | null;
        };
        ComputedFields: never;
        Insert: {
          added_by?: number | null;
          aliases?: string[] | null;
          audit_status?: string | null;
          auto_indexed?: boolean;
          backdrop_url?: string | null;
          created_at?: string;
          file_id: string;
          file_kind?: string;
          file_size?: number | null;
          genres?: string | null;
          id?: number;
          imdb_id?: string | null;
          language?: string | null;
          media_type?: string | null;
          original_title?: string | null;
          overview?: string | null;
          poster_url?: string | null;
          quality?: string | null;
          runtime?: number | null;
          search_text?: string | null;
          storage_chat_id?: number | null;
          storage_message_id?: number | null;
          title: string;
          tmdb_id?: number | null;
          tmdb_verified?: boolean | null;
          type?: string | null;
          year?: number | null;
        };
        Update: {
          added_by?: number | null;
          aliases?: string[] | null;
          audit_status?: string | null;
          auto_indexed?: boolean;
          backdrop_url?: string | null;
          created_at?: string;
          file_id?: string;
          file_kind?: string;
          file_size?: number | null;
          genres?: string | null;
          id?: number;
          imdb_id?: string | null;
          language?: string | null;
          media_type?: string | null;
          original_title?: string | null;
          overview?: string | null;
          poster_url?: string | null;
          quality?: string | null;
          runtime?: number | null;
          search_text?: string | null;
          storage_chat_id?: number | null;
          storage_message_id?: number | null;
          title?: string;
          tmdb_id?: number | null;
          tmdb_verified?: boolean | null;
          type?: string | null;
          year?: number | null;
        };
        Relationships: [];
      };
      payload_store: {
        Row: {
          data: NonNullable<Json>;
          expires_at: string;
          key: string;
        };
        ComputedFields: never;
        Insert: {
          data: NonNullable<Json>;
          expires_at?: string;
          key: string;
        };
        Update: {
          data?: NonNullable<Json>;
          expires_at?: string;
          key?: string;
        };
        Relationships: [];
      };
      pending_join_actions: {
        Row: {
          payload: NonNullable<Json>;
          updated_at: string;
          user_id: number;
        };
        ComputedFields: never;
        Insert: {
          payload: NonNullable<Json>;
          updated_at?: string;
          user_id: number;
        };
        Update: {
          payload?: NonNullable<Json>;
          updated_at?: string;
          user_id?: number;
        };
        Relationships: [];
      };
      pending_uploads: {
        Row: {
          admin_id: number;
          payload: NonNullable<Json>;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          admin_id: number;
          payload: NonNullable<Json>;
          updated_at?: string;
        };
        Update: {
          admin_id?: number;
          payload?: NonNullable<Json>;
          updated_at?: string;
        };
        Relationships: [];
      };
      requests: {
        Row: {
          created_at: string;
          episode: number | null;
          fulfilled_at: string | null;
          id: number;
          kind: string;
          season: number | null;
          series_key: string | null;
          status: string;
          title: string;
          tmdb_id: number | null;
          user_id: number;
          username: string | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          episode?: number | null;
          fulfilled_at?: string | null;
          id?: number;
          kind?: string;
          season?: number | null;
          series_key?: string | null;
          status?: string;
          title: string;
          tmdb_id?: number | null;
          user_id: number;
          username?: string | null;
        };
        Update: {
          created_at?: string;
          episode?: number | null;
          fulfilled_at?: string | null;
          id?: number;
          kind?: string;
          season?: number | null;
          series_key?: string | null;
          status?: string;
          title?: string;
          tmdb_id?: number | null;
          user_id?: number;
          username?: string | null;
        };
        Relationships: [];
      };
      search_logs: {
        Row: {
          chat_type: string | null;
          created_at: string;
          id: number;
          query: string;
          query_key: string;
          result_count: number;
          user_id: number;
        };
        ComputedFields: never;
        Insert: {
          chat_type?: string | null;
          created_at?: string;
          id?: number;
          query: string;
          query_key: string;
          result_count?: number;
          user_id: number;
        };
        Update: {
          chat_type?: string | null;
          created_at?: string;
          id?: number;
          query?: string;
          query_key?: string;
          result_count?: number;
          user_id?: number;
        };
        Relationships: [];
      };
      series_audit: {
        Row: {
          checked_at: string;
          combined: boolean;
          duplicate_of: number | null;
          episode_end: number | null;
          episode_start: number | null;
          fail_count: number;
          file_check: string | null;
          file_ref: Json | null;
          id: number;
          language: string | null;
          movie_id: number;
          quality: string | null;
          reasons: string[];
          run_id: number;
          season: number | null;
          series_key: string | null;
          series_title: string | null;
          status: string;
          tmdb_id: number | null;
        };
        ComputedFields: never;
        Insert: {
          checked_at?: string;
          combined?: boolean;
          duplicate_of?: number | null;
          episode_end?: number | null;
          episode_start?: number | null;
          fail_count?: number;
          file_check?: string | null;
          file_ref?: Json | null;
          id?: number;
          language?: string | null;
          movie_id: number;
          quality?: string | null;
          reasons?: string[];
          run_id: number;
          season?: number | null;
          series_key?: string | null;
          series_title?: string | null;
          status: string;
          tmdb_id?: number | null;
        };
        Update: {
          checked_at?: string;
          combined?: boolean;
          duplicate_of?: number | null;
          episode_end?: number | null;
          episode_start?: number | null;
          fail_count?: number;
          file_check?: string | null;
          file_ref?: Json | null;
          id?: number;
          language?: string | null;
          movie_id?: number;
          quality?: string | null;
          reasons?: string[];
          run_id?: number;
          season?: number | null;
          series_key?: string | null;
          series_title?: string | null;
          status?: string;
          tmdb_id?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "series_audit_run_id_fkey";
            columns: ["run_id"];
            isOneToOne: false;
            referencedRelation: "series_audit_runs";
            referencedColumns: ["id"];
          },
        ];
      };
      series_audit_runs: {
        Row: {
          counts: NonNullable<Json>;
          cursor_id: number;
          dry_run: boolean;
          finished_at: string | null;
          id: number;
          started_at: string;
          started_by: string | null;
          status: string;
        };
        ComputedFields: never;
        Insert: {
          counts?: NonNullable<Json>;
          cursor_id?: number;
          dry_run?: boolean;
          finished_at?: string | null;
          id?: number;
          started_at?: string;
          started_by?: string | null;
          status?: string;
        };
        Update: {
          counts?: NonNullable<Json>;
          cursor_id?: number;
          dry_run?: boolean;
          finished_at?: string | null;
          id?: number;
          started_at?: string;
          started_by?: string | null;
          status?: string;
        };
        Relationships: [];
      };
      series_reupload: {
        Row: {
          candidate_movie_id: number | null;
          combined: boolean;
          created_at: string;
          episode_end: number | null;
          episode_start: number | null;
          file_ref: Json | null;
          id: number;
          language: string | null;
          movie_id: number;
          note: string | null;
          quality: string | null;
          reason: string | null;
          resolved_movie_id: number | null;
          season: number | null;
          series_key: string;
          series_title: string;
          status: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          candidate_movie_id?: number | null;
          combined?: boolean;
          created_at?: string;
          episode_end?: number | null;
          episode_start?: number | null;
          file_ref?: Json | null;
          id?: number;
          language?: string | null;
          movie_id: number;
          note?: string | null;
          quality?: string | null;
          reason?: string | null;
          resolved_movie_id?: number | null;
          season?: number | null;
          series_key: string;
          series_title: string;
          status?: string;
          updated_at?: string;
        };
        Update: {
          candidate_movie_id?: number | null;
          combined?: boolean;
          created_at?: string;
          episode_end?: number | null;
          episode_start?: number | null;
          file_ref?: Json | null;
          id?: number;
          language?: string | null;
          movie_id?: number;
          note?: string | null;
          quality?: string | null;
          reason?: string | null;
          resolved_movie_id?: number | null;
          season?: number | null;
          series_key?: string;
          series_title?: string;
          status?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      tg_users: {
        Row: {
          first_name: string | null;
          joined_at: string;
          last_seen: string;
          message_count: number;
          telegram_id: number;
          username: string | null;
        };
        ComputedFields: never;
        Insert: {
          first_name?: string | null;
          joined_at?: string;
          last_seen?: string;
          message_count?: number;
          telegram_id: number;
          username?: string | null;
        };
        Update: {
          first_name?: string | null;
          joined_at?: string;
          last_seen?: string;
          message_count?: number;
          telegram_id?: number;
          username?: string | null;
        };
        Relationships: [];
      };
      user_daily_activity: {
        Row: {
          day: string;
          telegram_id: number;
        };
        ComputedFields: never;
        Insert: {
          day: string;
          telegram_id: number;
        };
        Update: {
          day?: string;
          telegram_id?: number;
        };
        Relationships: [];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      admin_daily_stats: {
        Args: {
          p_days?: number;
        };
        Returns: {
          day: string;
          new_users: number;
          active_users: number;
          downloads: number;
          requests: number;
        }[];
      };
      admin_search_report: {
        Args: {
          p_days?: number;
          p_limit?: number;
          p_zero_only?: boolean;
          p_search?: string;
        };
        Returns: {
          query: string;
          query_key: string;
          searches: number;
          users: number;
          zero_searches: number;
          last_result_count: number;
          last_at: string;
        }[];
      };
      admin_search_totals: {
        Args: {
          p_days?: number;
        };
        Returns: {
          searches: number;
          zero_searches: number;
          users: number;
          unique_queries: number;
        }[];
      };
      admin_top_downloads: {
        Args: {
          p_days?: number;
          p_limit?: number;
        };
        Returns: {
          title: string;
          media_type: string;
          downloads: number;
          users: number;
          last_at: string;
        }[];
      };
      cleanup_extra_data: {
        Args: Record<PropertyKey, never>;
        Returns: Json;
      };
      cleanup_insight_logs: {
        Args: Record<PropertyKey, never>;
        Returns: undefined;
      };
      cleanup_old_cached_data: {
        Args: Record<PropertyKey, never>;
        Returns: undefined;
      };
      cleanup_status: {
        Args: Record<PropertyKey, never>;
        Returns: Json;
      };
      db_usage: {
        Args: Record<PropertyKey, never>;
        Returns: Json;
      };
      movie_search_key: {
        Args: {
          p_title: string;
          p_original: string;
          p_aliases: string[];
        };
        Returns: string;
      };
      run_db_cleanup: {
        Args: Record<PropertyKey, never>;
        Returns: Json;
      };
      schedule_broadcast_hook: {
        Args: {
          app_url: string;
          hook_secret: string;
        };
        Returns: string;
      };
      search_movie_candidates: {
        Args: {
          q: string;
          lim?: number;
        };
        Returns: Database["public"]["Tables"]["movies"]["Row"][];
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

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    keyof DefaultSchema["Enums"] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    keyof DefaultSchema["CompositeTypes"] | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {},
  },
} as const;
