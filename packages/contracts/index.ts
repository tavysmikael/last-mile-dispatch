export type Point = [longitude: number, latitude: number];
export type Address = {
  street: string; number: string; district: string; city: string; postalCode: string; extra: string;
};
export type Label = Address & { tracking: string; recipient: string };
export type Candidate = { id: string; label: string; point: Point };
export type Status = 'pending' | 'delivered' | 'attempted';
export type Parcel = Label & {
  id: string; status: Status; photoRequired: boolean; loaded: boolean; proof: boolean;
  eventId?: string | null; lastNote?: string | null;
};
export type Stop = {
  id: string; address: string; point: Point; parcels: Parcel[];
  fixed: boolean; window: [number, number] | null; service: number;
};
export type Route = {
  revision: number; planningRevision: number; date: string; stops: Stop[]; drafts: Label[]; conflicts: string[];
};
export type Estimate = { minutes: number; kilometers: number; violations: string[]; elapsed: number };
export type Plan = { revision: number; order: string[]; original: Estimate; suggested: Estimate; source: string };
export type Delivery = {
  id: string; parcelId: string; revision: number; status: Exclude<Status, 'pending'>; note: string;
  occurredAt?: string;
};
export type Receipt = {
  id: string; conflict: boolean; revision: number; parcelStatus?: Delivery['status'] | null; parcelProof?: boolean | null;
};
export const fields: Record<keyof Label, string> = {
  tracking: 'Rastreio', recipient: 'Destinatário', postalCode: 'CEP', street: 'Logradouro',
  number: 'Número', district: 'Bairro', city: 'Cidade', extra: 'Complemento',
};
export const requiredFields: (keyof Label)[] = ['tracking', 'street', 'number', 'city'];
export const statuses: Record<Status, string> = {
  pending: 'Pendente', delivered: 'Entregue', attempted: 'Tentativa sem sucesso',
};
export function formatClock(minutes: number): string {
  return Math.floor(minutes / 60).toString().padStart(2, '0') + ':' + (minutes % 60).toString().padStart(2, '0');
}

export function parseLabel(lines: string[], barcode = ''): Label {
  const values: Label = {
    tracking: barcode.trim(), recipient: '', street: '', number: '', district: '', city: '', postalCode: '', extra: '',
  };
  const aliases: Record<string, keyof Label> = {
    rastreio: 'tracking', pedido: 'tracking', destinatario: 'recipient', cep: 'postalCode',
    logradouro: 'street', endereco: 'street', numero: 'number', bairro: 'district',
    cidade: 'city', complemento: 'extra',
  };
  let sender = false;
  for (const line of lines.flatMap(block => block.split('\n'))) {
    const match = /^\s*([^:]+):\s*(.*?)\s*$/.exec(line);
    const heading = (match?.[1] ?? line).trim().normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
    if (heading === 'remetente') {
      sender = true;
    } else if (heading === 'destinatario') {
      sender = false;
    }
    const field = aliases[heading];
    if (match && field && (!sender || field === 'tracking') && !values[field]) {
      values[field] = match[2];
    }
  }
  return values;
}

export const sampleLines = [
  'Rastreio: LMD-DEMO-104', 'Remetente: Depósito fictício', 'Cidade: Cidade do remetente',
  'Destinatário: Pessoa Demo', 'CEP: 80000-000', 'Logradouro: Rua Exemplo', 'Número: 12', 'Cidade: Curitiba',
];

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
export function createApi(base: string, token: string) {
  return async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    try {
      const response = await fetch(base.replace(/\/$/, '') + path, {
        ...init, signal: init.signal ?? controller.signal,
        headers: { Authorization: 'Bearer ' + token, ...init.headers },
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => null);
        throw new ApiError(response.status, typeof payload?.detail === 'string' ? payload.detail : 'Revise os dados e tente novamente.');
      }
      return await response.json();
    } finally {
      clearTimeout(timeout);
    }
  };
}
export function json(body: unknown, method = 'POST'): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}
