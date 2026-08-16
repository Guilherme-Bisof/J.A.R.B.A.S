# J.A.R.B.A.S. — Knowledge Management & Local-First Intelligence System

[![Python](https://img.shields.io/badge/Python-3.10+-3776AB?style=for-the-badge&logo=python&logoColor=white)](https://www.python.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-009688?style=for-the-badge&logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![React](https://img.shields.io/badge/React-18-61DAFB?style=for-the-badge&logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.0-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Ollama](https://img.shields.io/badge/Ollama-Local%20LLM-black?style=for-the-badge)](https://ollama.com/)
[![SQLite](https://img.shields.io/badge/SQLite-07405E?style=for-the-badge&logo=sqlite&logoColor=white)](https://www.sqlite.org/)

> Aplicação Full Stack local-first para centralização de conhecimento, anotações e documentos integrados a um motor de Inteligência Artificial local (LLM). O sistema implementa pipelines de ingestão de arquivos, extração de texto e recuperação contextual de informações (RAG simplificado) com foco em soberania de dados.

---

## 📋 Sumário

- [Sobre o Projeto](#sobre-o-projeto)
- [Funcionalidades Principais](#funcionalidades-principais)
- [Tecnologias Utilizadas](#tecnologias-utilizadas)
- [Arquitetura e Organização](#arquitetura-e-organização)
- [O Que Este Projeto Demonstra](#o-que-este-projeto-demonstra)
- [Como Executar a Aplicação](#como-executar-a-aplicação)
- [Melhorias Futuras](#melhorias-futuras)

---

## Sobre o Projeto

O **J.A.R.B.A.S.** simula o fluxo de um assistente inteligente de gestão de conhecimento pessoal e corporativo. A aplicação permite que o usuário faça o upload e estruturação de dados em um *Unified Vault*, utilizando um modelo de linguagem rodando localmente (Ollama / Llama 3) para categorizar conteúdos, extrair entidades/fatos e responder a consultas contextuais com base estrita nos documentos fornecidos.

O projeto resolve o problema de dependência de nuvem e privacidade de dados, demonstrando como integrar aplicações web modernas com pipelines de inteligência artificial aplicada.

---

## Funcionalidades Principais

* **Unified Vault:** Armazenamento relacional e indexado de notas, memórias, documentos e fatos técnicos sob a entidade `KnowledgeItem`.
* **Chat Contextual com IA (RAG Simplificado):** Chat interativo com LLM local que recupera documentos relevantes do Vault para embasar respostas analíticas.
* **Pipeline de Ingestão e Extração:** Upload e extração automatizada de texto para múltiplos formatos (`.pdf`, `.txt`, `.md`, `.csv` e arquivos de código-fonte).
* **Motor de Extração de Conhecimento:** Processamento de itens via IA para atribuição de categorias, geração de tags e extração de fatos estruturados.
* **Análise Direcionada de Documentos:** Consultas dedicadas a documentos específicos, garantindo respostas isoladas baseadas no arquivo-alvo.
* **Sistema de Links Relacionais Bidirecionais:** Associação e rastreabilidade entre registros com navegação cruzada por tópicos correlatos.
* **Interface SPA & Modo Desktop:** Dashboard reativo com navegação modular e opção de execução nativa via PyWebView.

---

## Tecnologias Utilizadas

* **Backend:** Python, FastAPI, Uvicorn, SQLModel (SQLAlchemy + Pydantic)
* **Inteligência Artificial & Pipelines:** Ollama (Llama 3 local), HTTPX, PyPDF2
* **Banco de Dados:** SQLite
* **Frontend:** TypeScript, React 18, Vite, Zustand (Gerenciamento de Estado Global), React Router DOM, Tailwind CSS, Lucide Icons, Axios, date-fns
* **Desktop Runtime:** PyWebView
* **Versionamento & Ambiente:** Git, GitHub, python-dotenv

---

## Arquitetura e Organização

A aplicação é construída com separação rigorosa de camadas e domínios:

```
J.A.R.B.A.S/
├── backend/
│   ├── main.py              # Ponto de entrada da API, configuração de CORS e rotas
│   ├── models.py            # Definição dos Schemas relacionais (SQLModel)
│   ├── database.py          # Gerenciamento de sessões e conexão SQLite
│   ├── config.py            # Variáveis de ambiente e system prompts
│   ├── core/
│   │   ├── ai/provider.py   # Provedor do cliente LLM (Ollama)
│   │   ├── ollama.py        # Pipelines de processamento e análise contextual
│   │   └── processor.py     # Motor de extração de arquivos
│   └── routers/             # Endpoints modulares isolados por domínio (vault, chat, docs, tags)
├── frontend/
│   └── src/
│       ├── store/           # Estado global com Zustand
│       ├── api/             # Camada de comunicação HTTP (Axios)
│       ├── views/           # Módulos de interface (Dashboard, Chat, Vault, Uploads)
│       └── types/           # Tipagens e interfaces TypeScript
└── main_gui.py              # Launcher desktop via PyWebView
```

--- 

## O Que Este Projeto Demonstra

* **Construção Full Stack Desacoplada:** Integração robusta entre frontend React/TypeScript e backend assíncrono em FastAPI.
* **IA Aplicada e Engenharia de Contexto:** Integração de modelos LLM locais sem consumo de créditos em APIs pagas, aplicando estratégias de RAG.
* **Modelagem Relacional de Dados:** Relacionamentos complexos (1:N e N:N com tabelas associativas) e validação de contratos com Pydantic/SQLModel.
* **Gestão de Estado Reativa:** Controle de fluxo assíncrono e cache local de estado no frontend com Zustand.
* **Manipulação e Extração de Mídias:** Tratamento de arquivos em disco e leitura dinâmica de streams binários.

---

## Como Executar a Aplicação

###  Pré-requisitos
* Python 3.10+
* Node.js 18+
* [Ollama](https://ollama.com/) instalado com o modelo `llama3` baixado (`ollama run llama3`)

### 1. Clonar o Repositório
```bash
git clone [https://github.com/Guilherme-Bisof/J.A.R.B.A.S.git](https://github.com/Guilherme-Bisof/J.A.R.B.A.S.git)
cd J.A.R.B.A.S
```

### 2. Configurar o Backend
```bash
cd backend
python -m venv venv
# Windows:
venv\Scripts\activate
# Linux/macOS:
source venv/bin/activate

pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```

### 3. Configurar o Frontend
```bash
cd ../frontend
npm install
npm run dev
```
Acesse a aplicação no navegador em: http://localhost:5173.

### Melhorias Futuras
- [ ] Implementação de busca vetorial com Embeddings e Vector Store (ChromaDB/FAISS).
- [ ] Streaming de respostas (Server-Sent Events) no chat da IA.
- [ ] Visualização em grafo bidirecional das conexões entre documentos.
- [ ] Suporte a formatos .docx e .xlsx.
- [ ] Implementação de testes automatizados com Pytest e Vitest.
