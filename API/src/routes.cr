get "/" do
  "Journals API"
end

def valid_user_setting_key?(setting_key : String) : Bool
  setting_key.bytesize <= 100 && !!(setting_key =~ /\A[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*\z/)
end

get "/install" do
  db.exec "
    CREATE TABLE IF NOT EXISTS users (
        id INTEGER,
        username TEXT,
        password TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY(id)
    );
  "
  db.exec "
    CREATE TABLE IF NOT EXISTS notebooks (
        id INTEGER,
        name TEXT,
        expanded INTEGER DEFAULT 1,
        user_id INTEGER,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY(id),
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
    );
  "
  db.exec "
    CREATE TABLE IF NOT EXISTS sections (
        id INTEGER,
        notebook_id INTEGER,
        name TEXT,
        user_id INTEGER,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY(id),
        FOREIGN KEY(notebook_id) REFERENCES notebooks(id) ON DELETE CASCADE
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
    );
  "
  db.exec "
    CREATE TABLE IF NOT EXISTS pages (
        id INTEGER,
        section_id INTEGER,
        name TEXT,
        type TEXT,
        content TEXT,
        user_id INTEGER,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY(id),
        FOREIGN KEY(section_id) REFERENCES sections(id) ON DELETE CASCADE
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
    );
  "
  db.exec "
    CREATE TABLE IF NOT EXISTS page_history (
        id INTEGER,
        page_id INTEGER,
        user_id INTEGER,
        content TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY(id),
        FOREIGN KEY(page_id) REFERENCES pages(id) ON DELETE CASCADE
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
    );
  "
  db.exec "
    CREATE TABLE IF NOT EXISTS page_uploads (
        id INTEGER,
        page_id INTEGER,
        user_id INTEGER,
        file_path TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY(id),
        FOREIGN KEY(page_id) REFERENCES pages(id) ON DELETE CASCADE
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
    );
  "

  user_version = db.scalar("PRAGMA user_version").as(Int64)

  if user_version === 0
    db.exec "ALTER TABLE pages ADD COLUMN sort_order INTEGER"
    db.exec "PRAGMA user_version = 1"
    user_version = 1
  end

  if user_version === 1
    db.exec "ALTER TABLE sections ADD COLUMN sort_order INTEGER"
    db.exec "PRAGMA user_version = 2"
    user_version = 2
  end

  if user_version === 2
    db.exec "ALTER TABLE pages ADD COLUMN font_size TEXT"
    db.exec "ALTER TABLE pages ADD COLUMN font_size_unit TEXT"
    db.exec "ALTER TABLE pages ADD COLUMN font TEXT"
    db.exec "PRAGMA user_version = 3"
    user_version = 3
  end

  if user_version === 3
    db.exec "ALTER TABLE pages ADD COLUMN view_only INTEGER DEFAULT 0"
    db.exec "PRAGMA user_version = 4"
    user_version = 4
  end

  if user_version === 4
    db.exec "
      CREATE TABLE IF NOT EXISTS profiles (
          id INTEGER,
          user_id INTEGER,
          name TEXT,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY(id),
          FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
      );
    "

    db.exec "ALTER TABLE notebooks ADD COLUMN profile_id INTEGER REFERENCES profiles(id)"

    db.exec "PRAGMA user_version = 5"

    user_version = 5
  end

  if user_version === 5
    db.exec "ALTER TABLE pages ADD COLUMN password TEXT"
    db.exec "PRAGMA user_version = 6"
    user_version = 6
  end

  if user_version === 6
    db.exec "ALTER TABLE pages ADD COLUMN parent_id INTEGER REFERENCES pages(id)"
    db.exec "PRAGMA user_version = 7"
    user_version = 7
  end

  if user_version === 7
    db.exec "
      CREATE TABLE IF NOT EXISTS mini_app_templates (
          id INTEGER,
          user_id INTEGER,
          name TEXT,
          description TEXT,
          is_public INTEGER DEFAULT 0,
          revision_counter INTEGER DEFAULT 0,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY(id),
          FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
      );
    "

    db.exec "
      CREATE TABLE IF NOT EXISTS mini_app_template_revisions (
          id INTEGER,
          template_id INTEGER,
          revision_number INTEGER,
          content TEXT,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY(id),
          FOREIGN KEY(template_id) REFERENCES mini_app_templates(id) ON DELETE CASCADE
      );
    "

    db.exec "
      CREATE TABLE IF NOT EXISTS mini_app_stars (
          id INTEGER,
          template_id INTEGER,
          user_id INTEGER,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY(id),
          FOREIGN KEY(template_id) REFERENCES mini_app_templates(id) ON DELETE CASCADE,
          FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
      );
    "

    db.exec "
      CREATE TABLE IF NOT EXISTS page_template_links (
          id INTEGER,
          page_id INTEGER,
          template_id INTEGER,
          last_revision_number INTEGER,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY(id),
          FOREIGN KEY(page_id) REFERENCES pages(id) ON DELETE CASCADE,
          FOREIGN KEY(template_id) REFERENCES mini_app_templates(id) ON DELETE CASCADE
      );
    "

    db.exec "PRAGMA user_version = 8"
    user_version = 8
  end

  if user_version === 8
    # Add high impact indexes for performance
    db.exec "CREATE INDEX IF NOT EXISTS idx_pages_top_level ON pages(section_id, user_id, sort_order) WHERE parent_id IS NULL"
    db.exec "CREATE INDEX IF NOT EXISTS idx_pages_children ON pages(parent_id, user_id, sort_order)"
    db.exec "CREATE INDEX IF NOT EXISTS idx_page_history_list ON page_history(page_id, user_id, created_at DESC)"
    db.exec "CREATE INDEX IF NOT EXISTS idx_page_uploads_list ON page_uploads(page_id, user_id, created_at DESC)"
    db.exec "CREATE INDEX IF NOT EXISTS idx_notebooks_user_profile ON notebooks(user_id, profile_id)"
    db.exec "CREATE INDEX IF NOT EXISTS idx_notebooks_user_default ON notebooks(user_id) WHERE profile_id IS NULL"
    db.exec "CREATE INDEX IF NOT EXISTS idx_sections_notebook_user ON sections(notebook_id, user_id)"
    db.exec "CREATE UNIQUE INDEX IF NOT EXISTS ux_mini_app_stars_template_user ON mini_app_stars(template_id, user_id)"
    db.exec "CREATE INDEX IF NOT EXISTS idx_mini_app_stars_user_template ON mini_app_stars(user_id, template_id)"
    db.exec "CREATE INDEX IF NOT EXISTS idx_mini_app_template_revisions ON mini_app_template_revisions(template_id, revision_number)"
    db.exec "CREATE UNIQUE INDEX IF NOT EXISTS ux_page_template_links_page ON page_template_links(page_id)"
    db.exec "PRAGMA user_version = 9"
    user_version = 9
  end

  if user_version === 9
    # Add pinned column to page_history so certain history items can be preserved
    begin
      db.exec "ALTER TABLE page_history ADD COLUMN pinned INTEGER DEFAULT 0"
    rescue
      # ignore if column exists or other alter errors on older sqlite
    end

    db.exec "PRAGMA user_version = 10"
    user_version = 10
  end

  if user_version === 10
    # Add FTS5 virtual table for full text search
    db.exec "
      CREATE VIRTUAL TABLE IF NOT EXISTS pages_fts USING fts5(
        name,
        content
      )
    "

    db.exec "INSERT INTO pages_fts(rowid, name, content) SELECT id, name, COALESCE(content, '') FROM pages"

    db.exec "
      CREATE TRIGGER IF NOT EXISTS pages_fts_insert AFTER INSERT ON pages BEGIN
        INSERT INTO pages_fts(rowid, name, content) VALUES (new.id, new.name, COALESCE(new.content, ''));
      END
    "

    db.exec "
      CREATE TRIGGER IF NOT EXISTS pages_fts_update AFTER UPDATE ON pages BEGIN
        UPDATE pages_fts SET name = new.name, content = COALESCE(new.content, '') WHERE rowid = new.id;
      END
    "

    db.exec "
      CREATE TRIGGER IF NOT EXISTS pages_fts_delete AFTER DELETE ON pages BEGIN
        DELETE FROM pages_fts WHERE rowid = old.id;
      END
    "

    db.exec "PRAGMA user_version = 11"
    user_version = 11
  end

  if user_version === 11
    db.exec "ALTER TABLE pages ADD COLUMN hide_title INTEGER DEFAULT 0"
    db.exec "PRAGMA user_version = 12"
    user_version = 12
  end

  if user_version === 12
    db.exec "
      CREATE TABLE IF NOT EXISTS page_links (
          id INTEGER PRIMARY KEY,
          source_page_id INTEGER NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
          target_page_id INTEGER NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
          UNIQUE(source_page_id, target_page_id)
      )
    "
    db.exec "CREATE INDEX IF NOT EXISTS idx_page_links_source ON page_links(source_page_id)"
    db.exec "CREATE INDEX IF NOT EXISTS idx_page_links_target ON page_links(target_page_id)"
    db.exec "PRAGMA user_version = 13"
    user_version = 13
  end

  if user_version === 13
    # Migrate MiniApp KV data: replace stored full upload URLs with relative paths
    # e.g. "http://localhost:9900/uploads/images/file.png" → "uploads/images/file.png"
    url_pattern = /(?:https?:\/\/[^\/\"]+\/)?uploads\/images\//

    pages = db.query_all(
      "SELECT id, content FROM pages WHERE type = 'MiniApp' AND content IS NOT NULL",
      as: {id: Int64, content: String}
    )
    pages.each do |page|
      migrated = page["content"].gsub(url_pattern, "")
      if migrated != page["content"]
        db.exec "UPDATE pages SET content = ? WHERE id = ?", migrated, page["id"]
      end
    end

    history = db.query_all(
      "SELECT ph.id, ph.content FROM page_history ph JOIN pages p ON p.id = ph.page_id WHERE p.type = 'MiniApp' AND ph.content IS NOT NULL AND ph.content LIKE '%/uploads/images/%'",
      as: {id: Int64, content: String}
    )
    history.each do |row|
      migrated = row["content"].gsub(url_pattern, "")
      if migrated != row["content"]
        db.exec "UPDATE page_history SET content = ? WHERE id = ?", migrated, row["id"]
      end
    end

    db.exec "PRAGMA user_version = 14"
    user_version = 14
  end

  if user_version === 14
    db.exec "ALTER TABLE notebooks ADD COLUMN deleted_at TIMESTAMP DEFAULT NULL"
    db.exec "ALTER TABLE sections ADD COLUMN deleted_at TIMESTAMP DEFAULT NULL"
    db.exec "ALTER TABLE pages ADD COLUMN deleted_at TIMESTAMP DEFAULT NULL"

    db.exec "
      CREATE TRIGGER IF NOT EXISTS pages_fts_soft_delete AFTER UPDATE OF deleted_at ON pages
      WHEN new.deleted_at IS NOT NULL AND old.deleted_at IS NULL
      BEGIN
        DELETE FROM pages_fts WHERE rowid = new.id;
      END
    "

    db.exec "
      CREATE TRIGGER IF NOT EXISTS pages_fts_restore AFTER UPDATE OF deleted_at ON pages
      WHEN new.deleted_at IS NULL AND old.deleted_at IS NOT NULL
      BEGIN
        INSERT INTO pages_fts(rowid, name, content) VALUES (new.id, new.name, COALESCE(new.content, ''));
      END
    "

    db.exec "CREATE INDEX IF NOT EXISTS idx_pages_deleted ON pages(user_id, deleted_at) WHERE deleted_at IS NOT NULL"
    db.exec "CREATE INDEX IF NOT EXISTS idx_sections_deleted ON sections(user_id, deleted_at) WHERE deleted_at IS NOT NULL"
    db.exec "CREATE INDEX IF NOT EXISTS idx_notebooks_deleted ON notebooks(user_id, deleted_at) WHERE deleted_at IS NOT NULL"

    db.exec "PRAGMA user_version = 15"
    user_version = 15
  end

  if user_version == 15
    db.exec "ALTER TABLE users ADD COLUMN role TEXT DEFAULT 'user'"
    db.exec "ALTER TABLE users ADD COLUMN last_seen_at TIMESTAMP"
    db.exec "UPDATE users SET role = 'admin' WHERE id = (SELECT MIN(id) FROM users)"
    db.exec "
      CREATE TABLE IF NOT EXISTS app_settings (
          key   TEXT PRIMARY KEY,
          value TEXT
      );
    "
    db.exec "INSERT OR IGNORE INTO app_settings (key, value) VALUES ('allow_registration', 'true')"
    db.exec "INSERT OR IGNORE INTO app_settings (key, value) VALUES ('activity_logging', 'true')"
    db.exec "
      CREATE TABLE IF NOT EXISTS activity_log (
          id         INTEGER PRIMARY KEY,
          user_id    INTEGER REFERENCES users(id) ON DELETE CASCADE,
          action     TEXT,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    "
    db.exec "CREATE INDEX IF NOT EXISTS activity_log_user_id ON activity_log(user_id)"
    db.exec "CREATE INDEX IF NOT EXISTS activity_log_created_at ON activity_log(created_at)"
    db.exec "PRAGMA user_version = 16"
    user_version = 16
  end

  if user_version == 16
    db.exec "CREATE INDEX IF NOT EXISTS idx_pages_user_active ON pages(user_id) WHERE deleted_at IS NULL"
    db.exec "PRAGMA user_version = 17"
    user_version = 17
  end

  if user_version == 17
    db.exec "
      CREATE TABLE IF NOT EXISTS user_settings (
          user_id INTEGER NOT NULL,
          setting_key TEXT NOT NULL,
          setting_value TEXT NOT NULL,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY(user_id, setting_key),
          FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
      );
    "
    db.exec "PRAGMA user_version = 18"
    user_version = 18
  end

  if user_version == 18
    # headers holds the secrets sent with every request, as a JSON object. It
    # is written by the owner and read only by the request route, never
    # returned by a listing.
    db.exec "
      CREATE TABLE IF NOT EXISTS integrations (
          id INTEGER PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          name TEXT NOT NULL,
          base_url TEXT NOT NULL,
          headers TEXT NOT NULL DEFAULT '{}',
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          deleted_at TIMESTAMP
      );
    "
    db.exec "CREATE UNIQUE INDEX IF NOT EXISTS idx_integrations_user_name ON integrations(user_id, name) WHERE deleted_at IS NULL"
    # Which Mini App pages may use which integration. A Mini App can run code
    # its owner did not write, from a template, so it asks first.
    db.exec "
      CREATE TABLE IF NOT EXISTS integration_grants (
          page_id INTEGER NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
          integration_id INTEGER NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          deleted_at TIMESTAMP,
          PRIMARY KEY(page_id, integration_id)
      );
    "
    db.exec "PRAGMA user_version = 19"
    user_version = 19
  end

  "Installation Complete!"
end

get "/notebooks" do |env|
  profile_id = env.params.query["profile_id"]

  notebooksAsStructure = {
    id:       Int64,
    name:     String,
    expanded: Bool
  }

  if profile_id == "null"
    params = {env.auth_id}
    append_to_query = " AND profile_id IS NULL AND deleted_at IS NULL"
    notebooks = db.query_all("SELECT id, name, expanded from notebooks WHERE user_id = ?" + append_to_query, *params, as: notebooksAsStructure)
  else
    params = {env.auth_id, profile_id}
    append_to_query = " AND profile_id = ? AND deleted_at IS NULL"
    notebooks = db.query_all("SELECT id, name, expanded from notebooks WHERE user_id = ?" + append_to_query, *params, as: notebooksAsStructure)
  end

  hashed_notebooks = [] of Hash(String, Int64 | String | Bool | Array(NamedTuple(id: Int64, name: String, notebook_id: Int64, sort_order: Int64 | Nil)))

  notebooks.each do |notebook|
    hashed_notebooks << {
      "id"       => notebook["id"],
      "name"     => notebook["name"],
      "expanded" => notebook["expanded"],
      "sections" => db.query_all("SELECT id, name, notebook_id, sort_order from sections where notebook_id = ? AND deleted_at IS NULL ORDER BY CASE WHEN sort_order THEN 0 ELSE 1 END, sort_order", notebook["id"], as: {
        id:   Int64,
        name: String,
        notebook_id: Int64,
        sort_order: Int64 | Nil
      }),
    }
  end

  env.response.content_type = "application/json"
  hashed_notebooks.to_json
end

post "/notebooks" do |env|
  notebook_name = env.params.json["notebookName"].as(String)
  profile_id = env.params.json["profileId"].as(Int64 | Nil)
  result = db.exec "INSERT INTO notebooks(name, profile_id, user_id) VALUES(?, ?, ?)", notebook_name, profile_id, env.auth_id
  log_activity(env.auth_id, "created_notebook")

  env.response.content_type = "application/json"
  {insertedRowId: result.last_insert_id}.to_json
end

post "/sections" do |env|
  notebook_id = env.params.json["notebookId"].as(Int64)
  section_name = env.params.json["sectionName"].as(String)
  result = db.exec "INSERT INTO sections(notebook_id, name, user_id) VALUES(?, ?, ?)", notebook_id, section_name, env.auth_id
  log_activity(env.auth_id, "created_section")

  env.response.content_type = "application/json"
  {insertedRowId: result.last_insert_id}.to_json
end

post "/pages" do |env|
  section_id = env.params.json["sectionId"].as(Int64)
  page_type = env.params.json["pageType"].as(String)
  page_name = env.params.json["pageName"].as(String)
  page_parent_id = env.params.json["pageParentId"].as(Int64 | Nil)

  hide_title = ["DrawIO", "Excalidraw", "Spreadsheet", "SpreadsheetV2", "MiniApp", "Kanban"].includes?(page_type) ? 1 : 0
  result = db.exec "INSERT INTO pages(section_id, type, name, parent_id, user_id, hide_title) VALUES(?, ?, ?, ?, ?, ?)", section_id, page_type, page_name, page_parent_id, env.auth_id, hide_title
  log_activity(env.auth_id, "created_page")

  created_at = db.query_one("SELECT created_at FROM pages WHERE id = ?", result.last_insert_id, as: {
    created_at: String
  })["created_at"]

  env.response.content_type = "application/json"
  {insertedRowId: result.last_insert_id, createdAt: created_at}.to_json
end

get "/pages/:section_id" do |env|
  section_id = env.params.url["section_id"]
  page_groups_only = env.params.query.has_key?("page_groups_only") ? env.params.query["page_groups_only"] == "true" : false

  pages_groups_only_query = ""

  if page_groups_only
    pages_groups_only_query = " AND pages.type = 'PageGroup'"
  end

  pages = db.query_all("
    SELECT
      pages.id,
      pages.name,
      pages.type,
      pages.font_size,
      pages.font_size_unit,
      pages.font,
      pages.view_only,
      (CASE WHEN pages.password IS NOT NULL THEN true ELSE false END) as password_exists,
      (CASE WHEN pages.password IS NOT NULL THEN true ELSE false END) as locked,
      pages.sort_order,
      pages.section_id,
      pages.created_at,
      sections.notebook_id,
      pages.hide_title
    FROM pages
    JOIN sections ON sections.id = pages.section_id
    WHERE pages.section_id = ? AND pages.user_id = ? AND pages.parent_id IS NULL AND pages.deleted_at IS NULL #{pages_groups_only_query}
    ORDER BY CASE WHEN pages.sort_order THEN 0 ELSE 1 END, pages.sort_order
  ", section_id, env.auth_id, as: {
    id:   Int64,
    name: String,
    type: String,
    font_size: String | Nil,
    font_size_unit: String | Nil,
    font: String | Nil,
    view_only: Bool,
    password_exists: Bool,
    locked: Bool,
    sort_order: Int64 | Nil,
    section_id: Int64,
    created_at: String,
    notebook_id: Int64,
    hide_title: Bool
  })

  env.response.content_type = "application/json"
  pages.to_json
end

delete "/pages/:page_id" do |env|
  page_id = env.params.url["page_id"]

  child_pages = db.query_all("SELECT id from pages WHERE parent_id = ? AND user_id = ?", page_id, env.auth_id, as: {
    id: Int64
  })

  page_ids = child_pages.map { |item| item[:id] }
  page_ids << page_id.to_i

  args = [*page_ids, env.auth_id] of DB::Any
  page_id_placeholder = page_ids.map { "?" }.join(", ")

  db.exec "UPDATE pages SET deleted_at = CURRENT_TIMESTAMP WHERE id IN (#{page_id_placeholder}) AND user_id = ?", args: args
  log_activity(env.auth_id, "deleted_page")

  env.response.content_type = "application/json"
  {success: true}.to_json
end

delete "/sections/:section_id" do |env|
  section_id = env.params.url["section_id"]

  db.exec "UPDATE pages SET deleted_at = CURRENT_TIMESTAMP WHERE section_id = ? AND user_id = ?", section_id, env.auth_id
  db.exec "UPDATE sections SET deleted_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?", section_id, env.auth_id
  log_activity(env.auth_id, "deleted_section")

  env.response.content_type = "application/json"
  {success: true}.to_json
end

def copy_page_uploads(db, data_directory, original_page_id, new_page_id, auth_id, original_content)
  new_content = original_content || ""

  uploads = db.query_all(
    "SELECT file_path FROM page_uploads WHERE page_id = ? AND user_id = ?",
    original_page_id, auth_id,
    as: { file_path: String }
  )

  uploads.each do |upload|
    old_file_path = upload["file_path"]
    old_full_path = ::File.join([data_directory, old_file_path])
    next unless File.exists?(old_full_path)

    file_basename = File.basename(old_file_path)
    new_filename = Time.utc.to_unix.to_s + "_" + file_basename
    new_file_path = "uploads/images/" + new_filename
    new_full_path = ::File.join([data_directory, new_file_path])

    File.copy(old_full_path, new_full_path)
    db.exec "INSERT INTO page_uploads(page_id, user_id, file_path) VALUES(?, ?, ?)", new_page_id, auth_id, new_file_path
    new_content = new_content.gsub(file_basename, new_filename)
  end

  unless uploads.empty?
    db.exec "UPDATE pages SET content = ? WHERE id = ?", new_content, new_page_id
  end
end

def soft_delete_notebook(db, notebook_id, auth_id)
  db.exec "UPDATE pages SET deleted_at = CURRENT_TIMESTAMP WHERE section_id IN (SELECT id FROM sections WHERE notebook_id = ? AND user_id = ?) AND user_id = ?", notebook_id, auth_id, auth_id
  db.exec "UPDATE sections SET deleted_at = CURRENT_TIMESTAMP WHERE notebook_id = ? AND user_id = ?", notebook_id, auth_id
  db.exec "UPDATE notebooks SET deleted_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?", notebook_id, auth_id
end

delete "/notebooks/:notebook_id" do |env|
  notebook_id = env.params.url["notebook_id"]

  soft_delete_notebook(db, notebook_id, env.auth_id)
  log_activity(env.auth_id, "deleted_notebook")

  env.response.content_type = "application/json"
  {success: true}.to_json
end

def extract_page_link_ids(content : String) : Array(Int64)
  ids = [] of Int64
  content.scan(/data-page-id=\\?"(\d+)\\?"/) { |m| ids << m[1].to_i64 }
  content.scan(/"pageId"\s*:\s*(\d+)/) { |m| ids << m[1].to_i64 }
  ids.uniq
end

# What a client quotes back to say which content its change was made from.
def page_revision(content : String | Nil) : String
  Digest::SHA256.hexdigest(content || "")[0, 16]
end

put "/pages/:page_id" do |env|
  page_id = env.params.url["page_id"]
  page_content = env.params.json["pageContent"].as(String)
  base_revision = env.params.json["baseRevision"]?.try(&.as?(String))

  # save page history
  existing = db.query_one("SELECT content, type FROM pages WHERE id = ? AND user_id = ?", page_id, env.auth_id, as: {content: String | Nil, type: String})
  existing_content = existing[:content]

  # The page is saved whole, so a save made from an older copy would undo
  # whatever was saved in between. A client that says what it started from is
  # refused instead. Without baseRevision nothing is checked. A page group's
  # content is only which page is open in it, where the last save should win.
  if base_revision && existing[:type] != "PageGroup" && base_revision != page_revision(existing_content) && existing_content != page_content
    env.response.content_type = "application/json"
    env.response.status_code = 409
    env.response << {error: "The page changed since it was read", revision: page_revision(existing_content)}.to_json
    next
  end

  if existing_content && existing_content != page_content
    db.exec "INSERT INTO page_history(page_id, user_id, content, pinned) VALUES(?, ?, ?, 0)", page_id, env.auth_id, existing_content
  end

  ## limit history entries to 100
  # Keep pinned entries regardless of age; only prune non-pinned entries to keep latest 100 non-pinned
  db.exec "DELETE FROM page_history WHERE page_id = ? AND user_id = ? AND pinned = 0 AND id NOT IN (
    SELECT id FROM page_history WHERE page_id = ? AND user_id = ? AND pinned = 0
    ORDER BY #{PAGE_HISTORY_ORDER_NEWEST_FIRST}
    LIMIT 100
  )", page_id, env.auth_id, page_id, env.auth_id
  # end of save page history

  result = db.exec "UPDATE pages SET content=?, updated_at=CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?", page_content, page_id, env.auth_id
  log_activity(env.auth_id, "edited_page")

  # Sync page links extracted from content
  if result.rows_affected > 0
    new_link_ids = extract_page_link_ids(page_content)
    db.exec "DELETE FROM page_links WHERE source_page_id = ?", page_id
    unless new_link_ids.empty?
      placeholders = (["?"] * new_link_ids.size).join(", ")
      query_args = [] of DB::Any
      query_args << page_id
      new_link_ids.each { |id| query_args << id }
      query_args << env.auth_id
      db.exec(
        "INSERT OR IGNORE INTO page_links(source_page_id, target_page_id) SELECT ?, id FROM pages WHERE id IN (#{placeholders}) AND user_id = ?",
        args: query_args
      )
    end
  end

  env.response.content_type = "application/json"
  {success: true, revision: page_revision(page_content)}.to_json
end

get "/pages/links/:page_id" do |env|
  page_id = env.params.url["page_id"]

  links = db.query_all("
    SELECT p.id, CASE WHEN p.parent_id IS NOT NULL THEN pg.name || ' > ' || p.name ELSE p.name END as name, p.type, s.name as section_name, n.name as notebook_name
    FROM page_links pl
    JOIN pages p ON p.id = pl.target_page_id
    JOIN sections s ON s.id = p.section_id
    JOIN notebooks n ON n.id = s.notebook_id
    LEFT JOIN pages pg ON pg.id = p.parent_id
    WHERE pl.source_page_id = ? AND p.user_id = ? AND p.deleted_at IS NULL
    ORDER BY name
  ", page_id, env.auth_id, as: {id: Int64, name: String, type: String, section_name: String, notebook_name: String})

  env.response.content_type = "application/json"
  links.to_json
end

get "/pages/backlinks/:page_id" do |env|
  page_id = env.params.url["page_id"]

  backlinks = db.query_all("
    SELECT p.id, CASE WHEN p.parent_id IS NOT NULL THEN pg.name || ' > ' || p.name ELSE p.name END as name, p.type, s.name as section_name, n.name as notebook_name
    FROM page_links pl
    JOIN pages p ON p.id = pl.source_page_id
    JOIN sections s ON s.id = p.section_id
    JOIN notebooks n ON n.id = s.notebook_id
    LEFT JOIN pages pg ON pg.id = p.parent_id
    WHERE pl.target_page_id = ? AND p.user_id = ? AND p.deleted_at IS NULL
    ORDER BY name
  ", page_id, env.auth_id, as: {id: Int64, name: String, type: String, section_name: String, notebook_name: String})

  env.response.content_type = "application/json"
  backlinks.to_json
end

get "/pages/info/:page_id" do |env|
  page_id = env.params.url["page_id"]

  pageType = {
    parent_id: Int64 | Nil,
    parent_name: String | Nil,
    parent_view_only: Bool | Nil,
    id:   Int64,
    name: String,
    type: String,
    font_size: String | Nil,
    font_size_unit: String | Nil,
    font: String | Nil,
    view_only: Bool,
    password_exists: Bool,
    locked: Bool,
    created_at: String,
    section_id: Int64,
    notebook_id: Int64,
    hide_title: Bool
  }

  begin
    page = db.query_one("
      SELECT
        pages.parent_id,
        page_group.name as parent_name,
        page_group.view_only as parent_view_only,
        pages.id,
        pages.name,
        pages.type,
        pages.font_size,
        pages.font_size_unit,
        pages.font,
        pages.view_only,
        (CASE WHEN pages.password IS NOT NULL THEN true ELSE false END) as password_exists,
        (CASE WHEN pages.password IS NOT NULL THEN true ELSE false END) as locked,
        pages.created_at,
        pages.section_id,
        sections.notebook_id,
        pages.hide_title
      FROM pages
      LEFT JOIN pages as page_group ON page_group.id = pages.parent_id
      JOIN sections ON sections.id = pages.section_id
      WHERE pages.id = ? AND pages.user_id = ? AND pages.deleted_at IS NULL
    ", page_id, env.auth_id, as: pageType)
  rescue
    env.response.content_type = "application/json"
    env.response.status_code = 400
    env.response << {"error": "Invalid page id"}.to_json
    next
  end

  env.response.content_type = "application/json"
  page.to_json
end

get "/pages/content/:page_id" do |env|
  page_id = env.params.url["page_id"]

  page = db.query_one("SELECT content from pages WHERE id = ? AND user_id = ? AND deleted_at IS NULL", page_id, env.auth_id, as: {content: Nil | String})

  env.response.content_type = "application/json"
  {content: page[:content], revision: page_revision(page[:content])}.to_json
end

# An open page asks this every few seconds to learn whether it was saved
# somewhere else, without fetching the content itself.
get "/pages/revision/:page_id" do |env|
  page_id = env.params.url["page_id"]

  page = db.query_one?("SELECT content from pages WHERE id = ? AND user_id = ? AND deleted_at IS NULL", page_id, env.auth_id, as: {content: Nil | String})

  unless page
    # Kemal answers any 404 with the `error 404` text, so no JSON goes here.
    env.response.status_code = 404
    next
  end
  env.response.content_type = "application/json"
  {revision: page_revision(page[:content])}.to_json
end

get "/user-settings/:setting_key" do |env|
  setting_key = env.params.url["setting_key"]
  unless valid_user_setting_key?(setting_key)
    env.response.content_type = "application/json"
    env.response.status_code = 400
    env.response << {error: "Invalid setting key"}.to_json
    next
  end

  setting = db.query_one?(
    "SELECT setting_value FROM user_settings WHERE user_id = ? AND setting_key = ?",
    env.auth_id,
    setting_key,
    as: {setting_value: String}
  )

  env.response.content_type = "application/json"
  setting ? setting["setting_value"] : "null"
end

put "/user-settings/:setting_key" do |env|
  setting_key = env.params.url["setting_key"]
  unless valid_user_setting_key?(setting_key)
    env.response.content_type = "application/json"
    env.response.status_code = 400
    env.response << {error: "Invalid setting key"}.to_json
    next
  end

  begin
    setting_value = env.params.json["settingValue"]?
    raise "Missing setting value" if setting_value.nil?
  rescue
    env.response.content_type = "application/json"
    env.response.status_code = 400
    env.response << {error: "Invalid setting value"}.to_json
    next
  end

  db.exec "
    INSERT INTO user_settings(user_id, setting_key, setting_value)
    VALUES(?, ?, ?)
    ON CONFLICT(user_id, setting_key) DO UPDATE SET
      setting_value = excluded.setting_value,
      updated_at = CURRENT_TIMESTAMP
  ", env.auth_id, setting_key, setting_value.to_json

  env.response.content_type = "application/json"
  {success: true}.to_json
end

delete "/user-settings/:setting_key" do |env|
  setting_key = env.params.url["setting_key"]
  unless valid_user_setting_key?(setting_key)
    env.response.content_type = "application/json"
    env.response.status_code = 400
    env.response << {error: "Invalid setting key"}.to_json
    next
  end

  db.exec "DELETE FROM user_settings WHERE user_id = ? AND setting_key = ?", env.auth_id, setting_key

  env.response.content_type = "application/json"
  {success: true}.to_json
end

put "/pages/name/:page_id" do |env|
  page_id = env.params.url["page_id"]
  page_name = env.params.json["pageName"].as(String)

  db.exec "UPDATE pages SET name=?, updated_at=CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?", page_name, page_id, env.auth_id

  env.response.content_type = "application/json"
  {success: true}.to_json
end

put "/pages/hide-title/:page_id" do |env|
  page_id = env.params.url["page_id"]
  hide_title = env.params.json["hideTitle"].as(Bool)

  hide_title_val = hide_title ? 1 : 0

  db.exec "UPDATE pages SET hide_title=?, updated_at=CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?", hide_title_val, page_id, env.auth_id

  env.response.content_type = "application/json"
  {success: true}.to_json
end

put "/pages/styles/:page_id" do |env|
  page_id = env.params.url["page_id"]

  font_size = env.params.json["fontSize"].as(String)
  font_size_unit = env.params.json["fontSizeUnit"].as(String)
  font = env.params.json["font"].as(String)

  db.exec "UPDATE pages SET font_size=?, font_size_unit=?, font=?, updated_at=CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?", font_size, font_size_unit, font, page_id, env.auth_id

  env.response.content_type = "application/json"
  {success: true}.to_json
end

put "/pages/view-only/:page_id" do |env|
  page_id = env.params.url["page_id"]

  view_only = env.params.json["viewOnly"].as(Bool)

  if view_only
    view_only = 1
  else
    view_only = 0
  end

  db.exec "UPDATE pages SET view_only=?, updated_at=CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?", view_only, page_id, env.auth_id

  env.response.content_type = "application/json"
  {success: true}.to_json
end

put "/pages/password-protect/:page_id" do |env|
  page_id = env.params.url["page_id"]

  password = env.params.json["password"].as(String)
  hashed_password = Crypto::Bcrypt::Password.create(password).to_s

  db.exec "UPDATE pages SET password=?, updated_at=CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?", hashed_password, page_id, env.auth_id

  env.response.content_type = "application/json"
  {success: true}.to_json
end

post "/pages/unlock/:page_id" do |env|
  page_id = env.params.url["page_id"]

  password = env.params.json["password"].as(String)

  hashed_current_password = db.scalar("SELECT password FROM pages WHERE id = ? AND user_id = ?", page_id, env.auth_id).as(String)
  stored_password = Crypto::Bcrypt::Password.new(hashed_current_password)

  env.response.content_type = "application/json"

  if stored_password.verify(password)
    {success: true}.to_json
  else
    {error: "Invalid Password"}.to_json
  end
end

put "/pages/change-password/:page_id" do |env|
  page_id = env.params.url["page_id"]

  current_password = env.params.json["currentPassword"].as(String)
  new_password = env.params.json["newPassword"].as(String)

  hashed_current_password = db.scalar("SELECT password FROM pages WHERE id = ? AND user_id = ?", page_id, env.auth_id).as(String)
  stored_password = Crypto::Bcrypt::Password.new(hashed_current_password)

  env.response.content_type = "application/json"

  if stored_password.verify(current_password)
    hashed_new_password = Crypto::Bcrypt::Password.create(new_password).to_s
    db.exec "UPDATE pages SET password=?, updated_at=CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?", hashed_new_password, page_id, env.auth_id
    {success: true}.to_json
  else
    {error: "Invalid Password"}.to_json
  end
end

post "/pages/remove-password/:page_id" do |env|
  page_id = env.params.url["page_id"]

  password = env.params.json["password"].as(String)

  hashed_current_password = db.scalar("SELECT password FROM pages WHERE id = ? AND user_id = ?", page_id, env.auth_id).as(String)
  stored_password = Crypto::Bcrypt::Password.new(hashed_current_password)

  env.response.content_type = "application/json"

  if stored_password.verify(password)
    db.exec "UPDATE pages SET password=null, updated_at=CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?", page_id, env.auth_id
    {success: true}.to_json
  else
    {error: "Invalid Password"}.to_json
  end
end

put "/sections/name/:section_id" do |env|
  section_id = env.params.url["section_id"]
  section_name = env.params.json["sectionName"].as(String)

  db.exec "UPDATE sections SET name=?, updated_at=CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?", section_name, section_id, env.auth_id
  log_activity(env.auth_id, "edited_section")

  env.response.content_type = "application/json"
  {success: true}.to_json
end

put "/notebooks/name/:notebook_id" do |env|
  notebook_id = env.params.url["notebook_id"]
  notebook_name = env.params.json["notebookName"].as(String)

  db.exec "UPDATE notebooks SET name=?, updated_at=CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?", notebook_name, notebook_id, env.auth_id
  log_activity(env.auth_id, "edited_notebook")

  env.response.content_type = "application/json"
  {success: true}.to_json
end

put "/notebooks/expanded/:notebook_id" do |env|
  notebook_id = env.params.url["notebook_id"]
  notebook_expanded = env.params.json["notebookExpanded"].as(Int64)

  db.exec "UPDATE notebooks SET expanded=?, updated_at=CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?", notebook_expanded, notebook_id, env.auth_id

  env.response.content_type = "application/json"
  {success: true}.to_json
end

post "/change-password" do |env|
  received_current_password = env.params.json["currentPassword"].as(String)
  new_password = env.params.json["newPassword"].as(String)

  hashed_current_password = db.scalar("SELECT password FROM users WHERE id = ?", env.auth_id).as(String)

  stored_password = Crypto::Bcrypt::Password.new(hashed_current_password)

  env.response.content_type = "application/json"

  if stored_password.verify(received_current_password)
    hashed_password = Crypto::Bcrypt::Password.create(new_password).to_s
    db.exec "UPDATE users SET password=?, updated_at=CURRENT_TIMESTAMP WHERE id = ?", hashed_password, env.auth_id

    {success: true}.to_json
  else
    {error: "Invalid Current Password"}.to_json
  end
end

post "/upload-image/:page_id" do|env|
  page_id = env.params.url["page_id"]

  found_page_for_user = db.scalar("SELECT id FROM pages WHERE id = ? AND user_id = ? AND deleted_at IS NULL", page_id, env.auth_id).as(Int64 | Nil)

  env.response.content_type = "application/json"

  if found_page_for_user
    file = env.params.files["image"].tempfile
    filename = env.params.files["image"].filename
    if filename
    	file_extension = File.extname(filename)
    else
    	file_extension = ""
    end

    FileUtils.mkdir_p(::File.join [data_directory, "uploads/images/"])

    unix_timestamp = Time.utc.to_unix.to_s

    file_path = ::File.join [data_directory, "uploads/images/", unix_timestamp + "_" + File.basename(file.path) + file_extension]

    File.open(file_path, "w") do |f|
      IO.copy(file, f)
    end

    file_path_to_save = "uploads/images/" + unix_timestamp + "_" + File.basename(file.path) + file_extension

    db.exec "INSERT INTO page_uploads(page_id, user_id, file_path) VALUES(?, ?, ?)", page_id, env.auth_id, file_path_to_save
    log_activity(env.auth_id, "uploaded_file")

    {imageUrl: file_path_to_save, filename: File.basename(file_path_to_save)}.to_json
  else
    {error: "Auth error"}.to_json
  end
end

get "/page-history/:page_id" do |env|
  page_id = env.params.url["page_id"]

  page_history = db.query_all("SELECT id, created_at, pinned FROM page_history WHERE page_id = ? AND user_id = ? ORDER BY #{PAGE_HISTORY_ORDER_NEWEST_FIRST}", page_id, env.auth_id, as: {
    id:   Int64,
    created_at: String,
    pinned: Int64 | Nil
  })

  env.response.content_type = "application/json"
  page_history.to_json
end

# Toggle pin/unpin for a history item (only owner)
put "/page-history/pin/:id" do |env|
  id = env.params.url["id"]
  begin
    pinned_val = env.params.json["pinned"].as(Bool)
  rescue
    env.response.content_type = "application/json"
    env.response.status_code = 400
    env.response << {error: "Invalid request body"}.to_json
    next
  end

  int_val = pinned_val ? 1 : 0
  db.exec "UPDATE page_history SET pinned = ? WHERE id = ? AND user_id = ?", int_val, id, env.auth_id

  env.response.content_type = "application/json"
  {success: true}.to_json
end

get "/page-history/content/:id" do |env|
  page_history_id = env.params.url["id"]

  page_history_content = db.scalar("SELECT content FROM page_history WHERE id = ? AND user_id = ?", page_history_id, env.auth_id).as(String | Nil)

  env.response.content_type = "application/json"
  {content: page_history_content}.to_json
end

post "/page-history/restore/:id" do |env|
  page_history_id = env.params.url["id"]

  page_history = db.query_one("SELECT page_id, content FROM page_history WHERE id = ? AND user_id = ?", page_history_id, env.auth_id, as: {
    page_id: Int64,
    content: String | Nil
  })

  # save page history
  existing_content = db.scalar("SELECT content FROM pages WHERE id = ? AND user_id = ?", page_history["page_id"], env.auth_id).as(String | Nil)

  if existing_content && existing_content != page_history["content"]
    db.exec "INSERT INTO page_history(page_id, user_id, content) VALUES(?, ?, ?)", page_history["page_id"], env.auth_id, existing_content
  end
  # end of save page history

  db.exec "UPDATE pages SET content=?, updated_at=CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?", page_history["content"], page_history["page_id"], env.auth_id

  env.response.content_type = "application/json"
  {success: true}.to_json
end

get "/page-uploads/:page_id" do |env|
  page_id = env.params.url["page_id"]

  page_uploads = db.query_all("SELECT id, file_path, created_at FROM page_uploads WHERE page_id = ? AND user_id = ? ORDER BY created_at DESC", page_id, env.auth_id, as: {
    id:   Int64,
    file_path: String,
    created_at: String
  })

  page_content = db.scalar("SELECT COALESCE(content, '') FROM pages WHERE id = ? AND user_id = ?", page_id, env.auth_id).as(String)

  result = page_uploads.map do |upload|
    filename = File.basename(upload["file_path"])
    used = page_content.includes?(filename)
    {id: upload["id"], file_path: upload["file_path"], created_at: upload["created_at"], used: used}
  end

  env.response.content_type = "application/json"
  result.to_json
end

delete "/page-uploads/delete/:id" do |env|
  id = env.params.url["id"]

  page_upload = db.query_one("SELECT file_path from page_uploads WHERE id = ? AND user_id = ?", id, env.auth_id, as: {
    file_path: String
  })

  puts page_upload["file_path"]
  file_path = ::File.join [data_directory, page_upload["file_path"]]
  File.delete(file_path)

  db.exec "DELETE FROM page_uploads WHERE id = ? AND user_id = ?", id, env.auth_id

  env.response.content_type = "application/json"
  {success: true}.to_json
end

# Delete a page upload by path or absolute URL (owned by the authenticated user)
# Expected JSON body: { "pageId": number, "path": string }
delete "/page-uploads/delete-by-path" do |env|
  begin
    page_id = env.params.json["pageId"].as(Int64)
    received_path = env.params.json["path"].as(String)
  rescue
    env.response.content_type = "application/json"
    env.response.status_code = 400
    env.response << {error: "Invalid request body"}.to_json
    next
  end

  # Normalize to stored relative path like "uploads/images/<file>"
  relative_path = received_path
  if idx = received_path.index("uploads/images/")
    relative_path = received_path[idx..-1]
  else
    # strip base URL if present or leading slash
    relative_path = received_path.lstrip('/').to_s
  end

  # Ensure the upload belongs to the user and page
  begin
    page_upload = db.query_one("SELECT id, file_path FROM page_uploads WHERE page_id = ? AND user_id = ? AND file_path = ?", page_id, env.auth_id, relative_path, as: {
      id: Int64,
      file_path: String
    })
  rescue
    env.response.content_type = "application/json"
    env.response.status_code = 404
    env.response << {error: "Upload not found"}.to_json
    next
  end

  file_path = ::File.join [data_directory, page_upload["file_path"]]
  begin
    File.delete(file_path)
  rescue
    # ignore missing file on disk, still delete DB row
  end

  db.exec "DELETE FROM page_uploads WHERE id = ? AND user_id = ?", page_upload["id"], env.auth_id

  env.response.content_type = "application/json"
  {success: true}.to_json
end

require "json"

private class PageIdSortOrder
  include JSON::Serializable

  property pageId : String
  property sortOrder : Int32
end

post "/pages/sort-order/update" do |env|
  page_sort_orders = Array(PageIdSortOrder).from_json(env.params.json["_json"].to_json)

  page_sort_orders.each do |page_sort_order|
    db.exec "UPDATE pages SET sort_order=?, updated_at=CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?", page_sort_order.sortOrder, page_sort_order.pageId, env.auth_id
  end
  log_activity(env.auth_id, "reordered_pages")

  env.response.content_type = "application/json"
  {success: true}.to_json
end

private class SectionIdSortOrder
  include JSON::Serializable

  property sectionId : Int32
  property sortOrder : Int32
end

post "/sections/sort-order/update" do |env|
  section_sort_orders = Array(SectionIdSortOrder).from_json(env.params.json["_json"].to_json)

  section_sort_orders.each do |section_sort_order|
    db.exec "UPDATE sections SET sort_order=?, updated_at=CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?", section_sort_order.sortOrder, section_sort_order.sectionId, env.auth_id
  end
  log_activity(env.auth_id, "reordered_sections")

  env.response.content_type = "application/json"
  {success: true}.to_json
end

post "/duplicate-page/:page_id" do |env|
  page_id = env.params.url["page_id"]
  page_group_id = env.params.json["pageGroupId"].as(Int64 | Nil)

  result = db.exec "
    INSERT INTO pages(section_id, name, type, content, user_id, sort_order, font_size, font_size_unit, font, view_only, password, parent_id, hide_title)
    SELECT section_id, name || ' (copy)' as name, type, content, user_id, -9999, font_size, font_size_unit, font, view_only, password, parent_id, hide_title
    FROM pages
    WHERE id = ? AND user_id = ?
  ", page_id, env.auth_id

  if result.rows_affected == 0
    env.response.content_type = "application/json"
    next {success: true}.to_json
  end

  new_page_id = result.last_insert_id

  original_page = db.query_one("SELECT id, section_id, type, content from pages WHERE id = ?", page_id, as: {
    id: Int64,
    section_id: Int64,
    type: String,
    content: String | Nil
  })

  copy_page_uploads(db, data_directory, original_page["id"], new_page_id, env.auth_id, original_page["content"])

  if original_page["type"] == "PageGroup"
    child_pages = db.query_all("
      SELECT id, content FROM pages
      WHERE parent_id = ? AND user_id = ? AND deleted_at IS NULL
      ORDER BY CASE WHEN sort_order THEN 0 ELSE 1 END, sort_order
    ", original_page["id"], env.auth_id, as: {
      id: Int64,
      content: String | Nil
    })

    child_pages.each do |child|
      child_result = db.exec "
        INSERT INTO pages(section_id, name, type, content, user_id, sort_order, font_size, font_size_unit, font, view_only, password, parent_id, hide_title)
        SELECT section_id, name, type, content, user_id, sort_order, font_size, font_size_unit, font, view_only, password, ?, hide_title
        FROM pages WHERE id = ? AND user_id = ?
      ", new_page_id, child["id"], env.auth_id

      new_child_id = child_result.last_insert_id
      copy_page_uploads(db, data_directory, child["id"], new_child_id, env.auth_id, child["content"])
    end
  end

  pages_for_section = Nil

  if page_group_id
    pages_for_section = db.query_all("
      SELECT id FROM pages
      WHERE parent_id = ? AND deleted_at IS NULL
      ORDER BY CASE WHEN pages.sort_order THEN 0 ELSE 1 END, pages.sort_order
    ", page_group_id, as: {
      id: Int64
    })
  else
    pages_for_section = db.query_all("
      SELECT id FROM pages
      WHERE section_id = ? AND deleted_at IS NULL
      ORDER BY CASE WHEN pages.sort_order THEN 0 ELSE 1 END, pages.sort_order
    ", original_page["section_id"], as: {
      id: Int64
    })
  end

  original_page_index = pages_for_section.index { |page_for_section| page_for_section["id"] == original_page["id"] }
  duplicate_page_index = pages_for_section.index { |page_for_section| page_for_section["id"] == new_page_id }

  if original_page_index && duplicate_page_index
    pages_for_section.insert(original_page_index, pages_for_section[duplicate_page_index])
    pages_for_section.delete_at(duplicate_page_index)

    pages_for_section.each_with_index do |page_for_section, index|
      db.exec "UPDATE pages SET sort_order=?, updated_at=CURRENT_TIMESTAMP WHERE id = ?", index + 1, page_for_section["id"]
    end
  end

  env.response.content_type = "application/json"
  {success: true}.to_json
end

put "/move-page/:page_id" do |env|
  page_id = env.params.url["page_id"]
  target_section_id = env.params.json["sectionId"].as(Int64)
  target_page_group_id = env.params.json["pageGroupId"].as(Int64 | Nil)

  if target_page_group_id
    db.exec "UPDATE pages SET section_id=?, parent_id=?, updated_at=CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?", target_section_id, target_page_group_id, page_id, env.auth_id
  else
    db.exec "UPDATE pages SET section_id=?, parent_id=NULL, updated_at=CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?", target_section_id, page_id, env.auth_id
  end

  env.response.content_type = "application/json"
  {success: true}.to_json
end

put "/move-section/:section_id" do |env|
  section_id = env.params.url["section_id"]
  target_notebook_id = env.params.json["notebookId"].as(Int64)

  db.exec "UPDATE sections SET notebook_id=?, updated_at=CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?", target_notebook_id, section_id, env.auth_id

  env.response.content_type = "application/json"
  {success: true}.to_json
end

put "/move-notebook/:notebook_id" do |env|
  notebook_id = env.params.url["notebook_id"]
  target_profile_id = env.params.json["profileId"].as(Int64|Nil)

  db.exec "UPDATE notebooks SET profile_id=?, updated_at=CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?", target_profile_id, notebook_id, env.auth_id

  env.response.content_type = "application/json"
  {success: true}.to_json
end

get "/profiles" do |env|
  profiles = db.query_all("SELECT id, name FROM profiles WHERE user_id = ? ORDER BY created_at ASC", env.auth_id, as: {
    id:   Int64 | Nil,
    name: String
  })

  profiles.insert(0, {id: nil, name: "Default"})

  env.response.content_type = "application/json"
  profiles.to_json
end

post "/profiles" do |env|
  profile_name = env.params.json["profileName"].as(String)
  result = db.exec "INSERT INTO profiles(name, user_id) VALUES(?, ?)", profile_name, env.auth_id
  log_activity(env.auth_id, "created_profile")

  env.response.content_type = "application/json"
  {insertedRowId: result.last_insert_id}.to_json
end

put "/profiles/name/:profile_id" do |env|
  profile_id = env.params.url["profile_id"]
  profile_name = env.params.json["profileName"].as(String)

  db.exec "UPDATE profiles SET name=?, updated_at=CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?", profile_name, profile_id, env.auth_id
  log_activity(env.auth_id, "edited_profile")

  env.response.content_type = "application/json"
  {success: true}.to_json
end

delete "/profiles/delete/:profile_id" do |env|
  profile_id = env.params.url["profile_id"]

  notebooks = db.query_all("SELECT id from notebooks WHERE profile_id = ? AND user_id = ?", profile_id, env.auth_id, as: {
    id: Int64
  })

  notebooks.each do |notebook|
    soft_delete_notebook(db, notebook["id"], env.auth_id)
  end

  db.exec "DELETE FROM profiles WHERE id = ? AND user_id = ?", profile_id, env.auth_id
  log_activity(env.auth_id, "deleted_profile")

  env.response.content_type = "application/json"
  {success: true}.to_json
end

get "/page-group/:page_id" do |env|
  page_id = env.params.url["page_id"]

  pages = db.query_all("
    SELECT
      pages.parent_id,
      pages.id,
      pages.name,
      pages.type,
      pages.font_size,
      pages.font_size_unit,
      pages.font,
      pages.view_only,
      (CASE WHEN pages.password IS NOT NULL THEN true ELSE false END) as password_exists,
      (CASE WHEN pages.password IS NOT NULL THEN true ELSE false END) as locked,
      pages.sort_order,
      pages.section_id,
      pages.created_at,
      sections.notebook_id,
      pages.hide_title
    FROM pages
    JOIN sections ON sections.id = pages.section_id
    WHERE pages.parent_id = ? AND pages.user_id = ? AND pages.deleted_at IS NULL
    ORDER BY CASE WHEN pages.sort_order THEN 0 ELSE 1 END, pages.sort_order
  ", page_id, env.auth_id, as: {
    parent_id: Int64,
    id:   Int64,
    name: String,
    type: String,
    font_size: String | Nil,
    font_size_unit: String | Nil,
    font: String | Nil,
    view_only: Bool,
    password_exists: Bool,
    locked: Bool,
    sort_order: Int64 | Nil,
    section_id: Int64,
    created_at: String,
    notebook_id: Int64,
    hide_title: Bool
  })

  env.response.content_type = "application/json"
  pages.to_json
end

get "/favorites-pages" do |env|
  # Get all Favorites pages for the user
  favorites_pages = db.query_all("
    SELECT
      pages.id,
      pages.name,
      pages.section_id,
      sections.notebook_id
    FROM pages
    JOIN sections ON sections.id = pages.section_id
    WHERE pages.user_id = ? AND pages.type = 'Favorites' AND pages.deleted_at IS NULL
    ORDER BY pages.name
  ", env.auth_id, as: {
    id: Int64,
    name: String,
    section_id: Int64,
    notebook_id: Int64
  })

  env.response.content_type = "application/json"
  favorites_pages.to_json
end

get "/favorites/:favorites_page_id" do |env|
  favorites_page_id = env.params.url["favorites_page_id"]

  # Get the favorites page content to retrieve the pageRefs
  favorites_content = db.query_one?(
    "SELECT content FROM pages WHERE id = ? AND user_id = ? AND type = 'Favorites' AND deleted_at IS NULL",
    favorites_page_id,
    env.auth_id,
    as: {content: String | Nil}
  )

  if favorites_content.nil? || favorites_content["content"].nil?
    env.response.content_type = "application/json"
    next "[]"
  end

  begin
    parsed_content = JSON.parse(favorites_content["content"].as(String))
    page_refs = parsed_content["pageRefs"]?.try &.as_a.map(&.as_i64) || [] of Int64
  rescue
    env.response.content_type = "application/json"
    next "[]"
  end

  if page_refs.empty?
    env.response.content_type = "application/json"
    next "[]"
  end

  # Get pages in the order specified by pageRefs
  pages = page_refs.compact_map do |page_id|
    db.query_one?(
      "
      SELECT
        pages.id,
        pages.name,
        pages.type,
        pages.font_size,
        pages.font_size_unit,
        pages.font,
        pages.view_only,
        (CASE WHEN pages.password IS NOT NULL THEN true ELSE false END) as password_exists,
        (CASE WHEN pages.password IS NOT NULL THEN true ELSE false END) as locked,
        pages.sort_order,
        pages.section_id,
        pages.created_at,
        sections.notebook_id,
        pages.parent_id,
        page_group.name as parent_name,
        pages.hide_title
      FROM pages
      JOIN sections ON sections.id = pages.section_id
      LEFT JOIN pages as page_group ON page_group.id = pages.parent_id
      WHERE pages.id = ? AND pages.user_id = ? AND pages.deleted_at IS NULL
      ",
      page_id,
      env.auth_id,
      as: {
        id:   Int64,
        name: String,
        type: String,
        font_size: String | Nil,
        font_size_unit: String | Nil,
        font: String | Nil,
        view_only: Bool,
        password_exists: Bool,
        locked: Bool,
        sort_order: Int64 | Nil,
        section_id: Int64,
        created_at: String,
        notebook_id: Int64,
        parent_id: Int64 | Nil,
        parent_name: String | Nil,
        hide_title: Bool
      }
    )
  end

  env.response.content_type = "application/json"
  pages.to_json
end

error 404 do
  "404: The page you're looking for doesn't exist"
end

get "/uploads/images/:file_name" do |env|
  file_name = env.params.url["file_name"]

  file_path = "#{data_directory}/uploads/images/#{file_name}"

  if File.exists?(file_path)
    # Verify ownership: ensure this file is owned by the authenticated user
    begin
      owned = db.scalar("SELECT 1 FROM page_uploads WHERE file_path = ? AND user_id = ?", "uploads/images/#{file_name}", env.auth_id).as(Int64 | Nil)
      if owned.nil?
        env.response.status_code = 404
        next
      end
    rescue
      env.response.status_code = 404
      next
    end
    begin
      env.response.content_type = MIME.from_filename(file_name)
    rescue exception
      env.response.content_type = "application/octet-stream"
    end

    # add caching to speed up loading of uploaded images / files
    last_modified = modification_time(file_path)
    add_cache_headers(env.response.headers, last_modified)

    if cache_request?(env, last_modified)
      env.response.status_code = 304
    else
      File.read(file_path)
    end
  else
    env.response.status_code = 404
  end
end

# Names, or with searchContent what the pages say. A caller that sends only
# those two gets ten matches for the query as one phrase. With `anyOrder` every
# word must match, in any order and from the start of a word in a page's text,
# `limit` asks for more matches, and those in `firstSectionId` come first, so a
# limit never cuts off the section on screen.
post "/pages/search" do |env|
  query = env.params.json["query"].as(String)
  search_content = env.params.json["searchContent"]?.try(&.as(Bool)) || false
  any_order = env.params.json["anyOrder"]?.try(&.as(Bool)) || false
  limit = (env.params.json["limit"]?.try(&.as(Int64)) || 10_i64).clamp(1_i64, 200_i64)
  first_section_id = env.params.json["firstSectionId"]?.try(&.as?(Int64)) || 0_i64

  terms = any_order ? query.split : [query]
  if terms.empty?
    env.response.content_type = "application/json"
    next "[]"
  end

  result = {
    id: Int64,
    name: String,
    type: String,
    parent_id: Int64 | Nil,
    parent_name: String | Nil,
    section_id: Int64,
    notebook_id: Int64,
    section_name: String,
    notebook_name: String,
    profile_id: Int64 | Nil,
    locked: Bool,
  }
  columns = "
    pages.id,
    CASE WHEN pages.parent_id IS NOT NULL THEN page_group.name || ' > ' || pages.name ELSE pages.name END as name,
    pages.type,
    pages.parent_id,
    page_group.name as parent_name,
    pages.section_id,
    sections.notebook_id,
    sections.name as section_name,
    notebooks.name as notebook_name,
    notebooks.profile_id,
    (pages.password IS NOT NULL) as locked
  "
  joins = "
    JOIN sections ON sections.id = pages.section_id
    JOIN notebooks ON notebooks.id = sections.notebook_id
    LEFT JOIN pages AS page_group ON page_group.id = pages.parent_id
  "

  env.response.content_type = "application/json"

  if search_content
    # A term with no letter or digit, such as a lone dash, is not in the index.
    terms = terms.select { |term| term.each_char.any?(&.alphanumeric?) } if any_order
    next "[]" if terms.empty?

    # Escape query for FTS5: wrap in quotes and escape internal quotes
    fts_query = terms.map { |term| "\"#{term.gsub("\"", "\"\"")}\"#{any_order ? "*" : ""}" }.join(" ")
    pages = db.query_all("
      SELECT #{columns}, snippet(pages_fts, -1, '<mark>', '</mark>', '...', 32) as snippet
      FROM pages_fts
      JOIN pages ON pages.id = pages_fts.rowid
      #{joins}
      WHERE pages_fts MATCH ? AND pages.user_id = ? AND pages.deleted_at IS NULL
      ORDER BY (pages.section_id = ?) DESC, rank
      LIMIT ?
    ", fts_query, env.auth_id, first_section_id, limit, as: result.merge({snippet: String}))
    next pages.to_json
  end

  # The wildcards of LIKE are ordinary characters in a page name.
  likes = terms.map { |term| any_order ? term.gsub(/[\\%_]/) { |character| "\\#{character}" } : term }
  args = [] of DB::Any
  args << env.auth_id
  likes.each { |term| args << "%#{term}%" }
  args << first_section_id << (any_order ? "#{likes.first}%" : "%") << limit
  pages = db.query_all("
    SELECT #{columns}
    FROM pages
    #{joins}
    WHERE pages.user_id = ? AND pages.deleted_at IS NULL
    #{likes.map { "AND CASE WHEN pages.parent_id IS NOT NULL THEN page_group.name || ' > ' || pages.name ELSE pages.name END LIKE ?#{any_order ? " ESCAPE '\\'" : ""}" }.join(" ")}
    ORDER BY (pages.section_id = ?) DESC, pages.name LIKE ? DESC, name
    LIMIT ?
  ", args: args, as: result)

  pages.to_json
end

# ─── Recycle Bin ─────────────────────────────────────────────────────────────

get "/recycle-bin" do |env|
  notebooks = db.query_all(
    "SELECT id, name, deleted_at FROM notebooks WHERE user_id = ? AND deleted_at IS NOT NULL ORDER BY deleted_at DESC",
    env.auth_id, as: {id: Int64, name: String, deleted_at: String}
  )

  sections = db.query_all("
    SELECT s.id, s.name, s.notebook_id, n.name as notebook_name, s.deleted_at
    FROM sections s
    JOIN notebooks n ON n.id = s.notebook_id
    WHERE s.user_id = ? AND s.deleted_at IS NOT NULL
    ORDER BY s.deleted_at DESC
  ", env.auth_id, as: {id: Int64, name: String, notebook_id: Int64, notebook_name: String, deleted_at: String})

  pages = db.query_all("
    SELECT p.id, p.name, p.type, p.section_id, s.name as section_name, n.name as notebook_name,
           p.parent_id, pg.name as page_group_name, p.deleted_at
    FROM pages p
    JOIN sections s ON s.id = p.section_id
    JOIN notebooks n ON n.id = s.notebook_id
    LEFT JOIN pages pg ON pg.id = p.parent_id
    WHERE p.user_id = ? AND p.deleted_at IS NOT NULL
    ORDER BY p.deleted_at DESC
  ", env.auth_id, as: {id: Int64, name: String, type: String, section_id: Int64, section_name: String, notebook_name: String, parent_id: Int64 | Nil, page_group_name: String | Nil, deleted_at: String})

  integrations = db.query_all(
    "SELECT id, name, base_url, deleted_at FROM integrations WHERE user_id = ? AND deleted_at IS NOT NULL ORDER BY deleted_at DESC",
    env.auth_id, as: {id: Int64, name: String, base_url: String, deleted_at: String}
  )

  env.response.content_type = "application/json"
  {notebooks: notebooks, sections: sections, pages: pages, integrations: integrations}.to_json
end

post "/recycle-bin/restore/notebook/:id" do |env|
  id = env.params.url["id"]

  db.exec "UPDATE notebooks SET deleted_at = NULL WHERE id = ? AND user_id = ?", id, env.auth_id
  db.exec "UPDATE sections SET deleted_at = NULL WHERE notebook_id = ? AND user_id = ?", id, env.auth_id
  db.exec "UPDATE pages SET deleted_at = NULL WHERE section_id IN (SELECT id FROM sections WHERE notebook_id = ? AND user_id = ?) AND user_id = ?", id, env.auth_id, env.auth_id

  env.response.content_type = "application/json"
  {success: true}.to_json
end

post "/recycle-bin/restore/section/:id" do |env|
  id = env.params.url["id"]

  # Auto-restore parent notebook if it was also soft-deleted
  db.exec "UPDATE notebooks SET deleted_at = NULL WHERE id = (SELECT notebook_id FROM sections WHERE id = ? AND user_id = ?) AND user_id = ?", id, env.auth_id, env.auth_id
  db.exec "UPDATE sections SET deleted_at = NULL WHERE id = ? AND user_id = ?", id, env.auth_id
  db.exec "UPDATE pages SET deleted_at = NULL WHERE section_id = ? AND user_id = ?", id, env.auth_id

  env.response.content_type = "application/json"
  {success: true}.to_json
end

post "/recycle-bin/restore/page/:id" do |env|
  id = env.params.url["id"]

  # Auto-restore parent notebook, section, and page group if soft-deleted
  db.exec "UPDATE notebooks SET deleted_at = NULL WHERE id = (SELECT s.notebook_id FROM sections s JOIN pages p ON p.section_id = s.id WHERE p.id = ? AND p.user_id = ?) AND user_id = ?", id, env.auth_id, env.auth_id
  db.exec "UPDATE sections SET deleted_at = NULL WHERE id = (SELECT section_id FROM pages WHERE id = ? AND user_id = ?) AND user_id = ?", id, env.auth_id, env.auth_id
  db.exec "UPDATE pages SET deleted_at = NULL WHERE id = (SELECT parent_id FROM pages WHERE id = ? AND user_id = ?) AND user_id = ?", id, env.auth_id, env.auth_id
  # Restore page and any children (PageGroup)
  db.exec "UPDATE pages SET deleted_at = NULL WHERE (id = ? OR parent_id = ?) AND user_id = ?", id, id, env.auth_id

  env.response.content_type = "application/json"
  {success: true}.to_json
end

delete "/recycle-bin/permanent/notebook/:id" do |env|
  id = env.params.url["id"]

  sections = db.query_all("SELECT id FROM sections WHERE notebook_id = ? AND user_id = ?", id, env.auth_id, as: {id: Int64})
  sections.each do |section|
    pages = db.query_all("SELECT id FROM pages WHERE section_id = ? AND user_id = ?", section["id"], env.auth_id, as: {id: Int64})
    pages.each do |page|
      page_uploads = db.query_all("SELECT file_path FROM page_uploads WHERE page_id = ? AND user_id = ?", page["id"], env.auth_id, as: {file_path: String})
      page_uploads.each do |upload|
        begin
          File.delete(::File.join([data_directory, upload["file_path"]]))
        rescue
        end
      end
    end
  end

  db.exec "DELETE FROM notebooks WHERE id = ? AND user_id = ? AND deleted_at IS NOT NULL", id, env.auth_id

  env.response.content_type = "application/json"
  {success: true}.to_json
end

delete "/recycle-bin/permanent/section/:id" do |env|
  id = env.params.url["id"]

  pages = db.query_all("SELECT id FROM pages WHERE section_id = ? AND user_id = ?", id, env.auth_id, as: {id: Int64})
  pages.each do |page|
    page_uploads = db.query_all("SELECT file_path FROM page_uploads WHERE page_id = ? AND user_id = ?", page["id"], env.auth_id, as: {file_path: String})
    page_uploads.each do |upload|
      begin
        File.delete(::File.join([data_directory, upload["file_path"]]))
      rescue
      end
    end
  end

  db.exec "DELETE FROM sections WHERE id = ? AND user_id = ? AND deleted_at IS NOT NULL", id, env.auth_id

  env.response.content_type = "application/json"
  {success: true}.to_json
end

delete "/recycle-bin/permanent/page/:id" do |env|
  id = env.params.url["id"]

  page_ids_result = db.query_all("SELECT id FROM pages WHERE (id = ? OR parent_id = ?) AND user_id = ?", id, id, env.auth_id, as: {id: Int64})
  page_ids = page_ids_result.map { |p| p["id"] }

  unless page_ids.empty?
    placeholders = page_ids.map { "?" }.join(", ")
    args = [*page_ids, env.auth_id] of DB::Any
    page_uploads = db.query_all("SELECT file_path FROM page_uploads WHERE page_id IN (#{placeholders}) AND user_id = ?", args: args, as: {file_path: String})
    page_uploads.each do |upload|
      begin
        File.delete(::File.join([data_directory, upload["file_path"]]))
      rescue
      end
    end
  end

  db.exec "DELETE FROM pages WHERE (id = ? OR parent_id = ?) AND user_id = ? AND deleted_at IS NOT NULL", id, id, env.auth_id

  env.response.content_type = "application/json"
  {success: true}.to_json
end

delete "/recycle-bin/permanent/all" do |env|
  # Collect and delete all upload files belonging to soft-deleted pages
  deleted_uploads = db.query_all(
    "SELECT pu.file_path FROM page_uploads pu JOIN pages p ON p.id = pu.page_id WHERE p.user_id = ? AND p.deleted_at IS NOT NULL",
    env.auth_id, as: {file_path: String}
  )
  deleted_uploads.each do |upload|
    begin
      File.delete(::File.join([data_directory, upload["file_path"]]))
    rescue
    end
  end

  db.exec "DELETE FROM pages WHERE user_id = ? AND deleted_at IS NOT NULL", env.auth_id
  db.exec "DELETE FROM sections WHERE user_id = ? AND deleted_at IS NOT NULL", env.auth_id
  db.exec "DELETE FROM notebooks WHERE user_id = ? AND deleted_at IS NOT NULL", env.auth_id
  # Takes the saved secret headers with it.
  db.exec "DELETE FROM integration_grants WHERE integration_id IN (SELECT id FROM integrations WHERE user_id = ? AND deleted_at IS NOT NULL)", env.auth_id
  db.exec "DELETE FROM integrations WHERE user_id = ? AND deleted_at IS NOT NULL", env.auth_id

  env.response.content_type = "application/json"
  {success: true}.to_json
end
