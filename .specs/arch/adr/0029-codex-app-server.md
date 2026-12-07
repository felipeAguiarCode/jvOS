# ADR-0029 — Codex App Server no JARVIS

**Status** Aceito em 2026-12-07

## Contexto

O JARVIS precisa oferecer Claude Code e Codex na abertura. A interface compartilha o histórico das conversas, com continuidade independente no provedor selecionado.

## Decisão

- Claude segue o processo definido no ADR-0028. Codex usa um App Server local por instância do JARVIS, com JSON por linha e um thread por conversa.
- O Codex recebe um perfil local dedicado. O fluxo de login do App Server usa o navegador. O catálogo vem de `model/list`.
- Os turnos usam `environments: []`. O Codex recebe apenas o MCP local do JARVIS, com um catálogo próprio que inclui operações de Markdown confinadas.
- O histórico do app guarda os identificadores dos dois provedores. A troca de provedor implica uma nova abertura. O modelo recebe a pergunta da vez e retoma apenas seu próprio contexto.

## Referência

[Codex App Server](https://learn.chatgpt.com/docs/app-server)
