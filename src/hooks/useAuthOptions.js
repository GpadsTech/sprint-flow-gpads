import { useCallback, useEffect, useState } from "react";
import { getAuthOptions } from "@/api/client";
import { normalizeAuthOptions } from "@/lib/authOptions";
import { apiErrorMessage } from "@/lib/apiErrors";

export default function useAuthOptions() {
  const [options, setOptions] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setOptions(normalizeAuthOptions(await getAuthOptions()));
    } catch (err) {
      setOptions(null);
      setError(apiErrorMessage(err, "Não foi possível carregar os métodos de entrada."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return { options, error, loading, retry: load };
}
