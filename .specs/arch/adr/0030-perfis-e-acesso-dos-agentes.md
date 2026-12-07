# ADR-0030 — Perfis e acesso local dos contatos-agentes

**Status** Aceito em 2026-12-07

## Decisão

- O painel edita o nome de exibição e os arquivos `soul.md` e `memory.md` do contato. O identificador permanece estável e serve de base para o avatar Pixelbot gerado localmente.
- O contato usa as ferramentas da conta do Windows. Claude Code usa `bypassPermissions`. Codex recebe o ambiente local com `danger-full-access` e aprovação `never`. O JARVIS usa sua política de confinamento.
- O chat registra ações e arquivos. O cartão de um arquivo externo seleciona a entrada no Explorador. Os editores do jvOS continuam atendendo às notas e aos rascunhos.

Atualiza a política dos contatos do [ADR-0028](0028-processo-claude-code-conversa-ate-cinco.md) e o ambiente por turno do [ADR-0029](0029-codex-app-server.md).
