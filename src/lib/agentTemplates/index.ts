import baseSoul from "./soul.md?raw";
import baseMemory from "./memory.md?raw";
import automation from "./automation.md?raw";
import research from "./research.md?raw";
import planning from "./planning.md?raw";

export const baseAgentDocuments = { soul: baseSoul.trim(), memory: baseMemory.trim() };

export const agentTemplates = [
  { name: "Automação", description: "Cria e valida fluxos para tarefas repetitivas.", soul: automation.trim() },
  { name: "Pesquisa", description: "Investiga perguntas e reúne evidências.", soul: research.trim() },
  { name: "Planejamento", description: "Organiza projetos, prioridades e entregas.", soul: planning.trim() },
] as const;

export const soulTemplates = [baseAgentDocuments.soul, ...agentTemplates.map((template) => template.soul)];
