-- ================================================
-- SnapID v2 - Migration: Álbuns/Pastas Virtuais
-- Adiciona tabela `albums` e coluna `album_id` em `files`
-- ================================================

USE snapid_db;

-- -----------------------------------------------
-- 8. Tabela de Álbuns/Pastas Virtuais
-- -----------------------------------------------
CREATE TABLE IF NOT EXISTS albums (
    id INT AUTO_INCREMENT PRIMARY KEY,
    client_id INT NOT NULL,
    name VARCHAR(100) NOT NULL,
    description VARCHAR(255) DEFAULT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE,
    INDEX idx_client (client_id),
    UNIQUE KEY uk_client_album (client_id, name)
) ENGINE=InnoDB;

-- -----------------------------------------------
-- Adicionar album_id à tabela files
-- ON DELETE SET NULL: ao excluir álbum, arquivos ficam sem álbum
-- -----------------------------------------------
ALTER TABLE files ADD COLUMN album_id INT DEFAULT NULL AFTER client_id;
ALTER TABLE files ADD INDEX idx_album (album_id);
ALTER TABLE files ADD CONSTRAINT fk_files_album FOREIGN KEY (album_id) REFERENCES albums(id) ON DELETE SET NULL;
