function validCount(value) {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) return null;
  return value;
}

function validQueued(value) {
  if (value === true) return true;
  return validCount(value);
}

export function readEmailQueueResult(result) {
  const payload =
    result && typeof result === "object" && Object.prototype.hasOwnProperty.call(result, "data")
      ? result.data
      : result;

  const data = payload && typeof payload === "object" ? payload : {};
  return {
    queued: validQueued(data.queued),
    sent: validCount(data.sent),
  };
}

export function meetingInviteQueueNotice(queue) {
  const queued = queue?.queued;

  if (queued === 0) {
    return {
      title: "Nenhum convite enfileirado",
      description: "Não houve notificações para adicionar à fila de envio.",
    };
  }

  if (queued === null || queued === undefined) {
    return {
      title: "Estado da fila indisponível",
      description: "A API não informou se as notificações foram enfileiradas.",
    };
  }

  if (queued === true) {
    return {
      title: "Convites enfileirados",
      description: "As notificações foram adicionadas à fila de envio.",
    };
  }

  return {
    title: "Convites enfileirados",
    description: `${queued} convite(s) na fila de envio.`,
  };
}

