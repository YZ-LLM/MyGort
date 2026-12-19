# vendor/ollama

Paketlemeden önce `scripts/fetch-ollama.sh` Ollama'yı buraya indirir (tauri `beforeBuildCommand`). İndirilen dosyalar git dışıdır;
bu dosya yalnız paket kaynağı deseni (`../vendor/ollama/**/*`) her ortamda eşleşsin diye tutulur.
