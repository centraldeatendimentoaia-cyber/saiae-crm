/** O pipeline fica atrás de flag: desligado por padrão (PIPELINE_ATIVO=true liga). Arquivo à parte para o servidor de WhatsApp checar sem carregar o Next. */
export const pipelineAtivo = () => process.env.PIPELINE_ATIVO === "true";
