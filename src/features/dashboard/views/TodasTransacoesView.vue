<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue';
import { useConnectionStore } from '@/stores/connection.store';
import { financeService } from '../services/finance.service';
import type { TransacaoApiItem } from '../types/finance.types';
import { Search, ShoppingBag, ShoppingCart, ArrowDownLeft, Receipt } from 'lucide-vue-next';

const connectionStore = useConnectionStore();

const searchQuery = ref('');
const date = new Date();
function monthYearLabel(monthOffset: number): string {
  const monthDate = new Date(date.getFullYear(), date.getMonth() - monthOffset, 1);
  const monthName = monthDate.toLocaleString('pt-BR', { month: 'long' });
  return `${monthName.charAt(0).toUpperCase() + monthName.slice(1)} ${monthDate.getFullYear()}`;
}

const currentMonthYear = monthYearLabel(0);

const selectedPeriod = ref(currentMonthYear);
const customPeriod = ref({ start: '', end: '' });
const selectedAccount = ref<string | number>('Todas');
const filterType = ref<'TODAS' | 'ENTRADAS' | 'SAIDAS'>('TODAS');

const loading = ref(true);
const error = ref<string | null>(null);
const transacoes = ref<TransacaoApiItem[]>([]);

const periodOptions = computed(() => [
  monthYearLabel(0),
  monthYearLabel(1),
  monthYearLabel(2),
  'Personalizado',
]);

function formatCurrency(val: number): string {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Math.abs(val || 0));
}

// Formata data ISO (YYYY-MM-DD) para DD/MM/YYYY
function formatDate(dateStr: string): string {
  if (!dateStr) return '';
  
  // Pega apenas a parte antes do 'T' (ano-mês-dia)
  const cleanDate = dateStr.split('T')[0];
  const parts = cleanDate.split('-');
  
  if (parts.length === 3) {
    const [year, month, day] = parts;
    return `${day}/${month}/${year}`;
  }
  
  return dateStr;
}

// A API pode enviar o horário em `hora` ou junto com a data ISO. Quando a data
// tem fuso horário, Date converte o instante para o fuso local do usuário.
function transactionTime(t: TransacaoApiItem): string {
  const time = t.hora?.trim() || '';
  if (time) {
    const match = time.match(/^(\d{1,2}:\d{2})(?::\d{2})?/);
    if (match) return match[1].padStart(5, '0');
  }

  if (t.data.includes('T')) {
    const parsed = new Date(t.data);
    if (!Number.isNaN(parsed.getTime())) {
      return new Intl.DateTimeFormat('pt-BR', {
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }).format(parsed);
    }
  }

  return '—';
}

function transactionDay(t: TransacaoApiItem): string {
  if (t.data.includes('T')) {
    const parsed = new Date(t.data);
    if (!Number.isNaN(parsed.getTime())) {
      const year = parsed.getFullYear();
      const month = String(parsed.getMonth() + 1).padStart(2, '0');
      const day = String(parsed.getDate()).padStart(2, '0');
      return `${year}-${month}-${day}`;
    }
  }
  return t.data.split('T')[0];
}

function normalized(value: string | undefined): string {
  return (value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
}

function isCreditCardTransaction(t: TransacaoApiItem): boolean {
  const metadata = normalized(`${t.conta ?? ''} ${t.formaPagamento ?? ''} ${t.tipoPagamentoTag ?? ''}`)
  return metadata.includes('cartao') || metadata.includes('credit card') || metadata.includes('credito')
}

function isDuplicateCardBillPayment(t: TransacaoApiItem): boolean {
  if ((t.valor || 0) <= 0 || !isCreditCardTransaction(t)) return false
  const description = normalized(t.descricao)
  const metadata = normalized(`${t.categoria ?? ''} ${t.tipoPagamentoTag ?? ''}`)
  return /(pagamento|payment|transfer|transferencia)/.test(description) && /(fatura|cartao|credit card)/.test(`${description} ${metadata}`)
}

function isPositive(t: TransacaoApiItem): boolean {
  if (isCreditCardTransaction(t)) return /estorno|reembolso|refund|cashback/i.test(t.descricao)
  const type = normalized(t.tipo)
  if (type === 'entrada' || type === 'receita') return true
  if (type === 'saida' || type === 'despesa') return false
  return (t.valor || 0) > 0;
}

const months: Record<string, string> = {
  'Janeiro': '01',
  'Fevereiro': '02',
  'Março': '03',
  'Abril': '04',
  'Maio': '05',
  'Junho': '06',
  'Julho': '07',
  'Agosto': '08',
  'Setembro': '09',
  'Outubro': '10',
  'Novembro': '11',
  'Dezembro': '12'
};

// Função para carregar transações baseada no itemId
async function carregarTransacoes(itemId: string | number) {
  loading.value = true;
  error.value = null;
  transacoes.value = []; // Limpa transações anteriores

  try {
    if (itemId === 'Todas') {
      // Busca transações de cada conexão individualmente e concatena
      const ids = connectionStore.connections.map(c => c.external_connection_id);
      const allTransacoes: TransacaoApiItem[] = [];
      
      for (const id of ids) {
        if (id) {
          try {
            const res = await financeService.getTransacoes(String(id));
            if (res && res.transacoes) {
              allTransacoes.push(...res.transacoes);
            }
          } catch (e) {
            console.error(`Erro ao buscar transações para ${id}:`, e);
          }
        }
      }
      transacoes.value = allTransacoes;
    } else {
      const conn = connectionStore.connections.find(c => c.id === itemId);
      const idToFetch = conn ? conn.external_connection_id : null;
      
      if (!idToFetch) {
        error.value = 'Nenhuma conexão financeira ativa selecionada.';
        return;
      }
      
      const res = await financeService.getTransacoes(String(idToFetch));
      transacoes.value = res?.transacoes || [];
    }
  } catch (err: any) {
    error.value = 'Erro ao carregar as transações.';
  } finally {
    loading.value = false;
  }
}

// Watcher para recarregar transações quando a conta selecionada mudar
watch(selectedAccount, (newVal) => {
  carregarTransacoes(newVal);
});

// Filtra transações apenas por busca, tipo e período
const transacoesFiltradas = computed(() => {
  return transacoes.value.filter(t => {
    // A API também lista o crédito de quitação na conta do cartão; a saída na conta bancária
    // já é o lançamento correto e evita somar o pagamento duas vezes.
    if (isDuplicateCardBillPayment(t)) return false

    const entrada = isPositive(t);
    
    if (filterType.value === 'ENTRADAS' && !entrada) return false;
    if (filterType.value === 'SAIDAS' && entrada) return false;
    
    if (searchQuery.value && !t.descricao.toLowerCase().includes(searchQuery.value.toLowerCase())) {
      return false;
    }

    if (selectedPeriod.value !== 'Personalizado') {
      const [monthName, year] = selectedPeriod.value.split(' ');
      const month = months[monthName];
      if (month && year && !transactionDay(t).startsWith(`${year}-${month}`)) {
        return false;
      }
    } else if (customPeriod.value.start && customPeriod.value.end) {
      const transactionDate = transactionDay(t);
      if (transactionDate < customPeriod.value.start || transactionDate > customPeriod.value.end) {
        return false;
      }
    }

    return true;
  });
});

const totalEntradas = computed(() => {
  return transacoesFiltradas.value
    .filter(t => isPositive(t))
    .reduce((acc, curr) => acc + (curr.valor || 0), 0);
});

const totalSaidas = computed(() => {
  return transacoesFiltradas.value
    .filter(t => !isPositive(t))
    .reduce((acc, curr) => acc + Math.abs(curr.valor || 0), 0);
});

// Agrupamento por data para exibição correta
const transacoesAgrupadas = computed(() => {
  const grupos: Record<string, { itens: TransacaoApiItem[]; totalEntradas: number; totalSaidas: number }> = {};

  transacoesFiltradas.value.forEach(t => {
    const key = transactionDay(t) || 'Outros';
    if (!grupos[key]) {
      grupos[key] = { itens: [], totalEntradas: 0, totalSaidas: 0 };
    }
    grupos[key].itens.push(t);
    
    if (isPositive(t)) {
      grupos[key].totalEntradas += t.valor;
    } else {
      grupos[key].totalSaidas += Math.abs(t.valor);
    }
  });

  return grupos;
});

onMounted(async () => {
  await connectionStore.load();
  await carregarTransacoes('Todas');
});
</script>

<template>
  <div class="p-8 max-w-7xl mx-auto space-y-6 bg-gray-50/50 min-h-screen">
    <!-- Title -->
    <div>
      <h1 class="text-2xl font-bold tracking-tight text-gray-900">Todas Transações</h1>
      <p class="text-sm text-gray-500">Veja suas transações filtradas por data</p>
    </div>

    <div class="flex flex-col md:flex-row md:items-center justify-between gap-4">
      <div class="relative flex-1 max-w-md">
        <Search class="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
        <input
          v-model="searchQuery"
          type="text"
          placeholder="Buscar transação, loja, valor ou tag..."
          class="w-full pl-9 pr-4 py-2 bg-white border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-black/5"
        />
      </div>

      <div class="flex flex-col gap-2">
        <div class="flex items-center space-x-2 text-xs font-medium">
          <button
            v-for="period in periodOptions"
            :key="period"
            @click="selectedPeriod = period"
            :class="[
              'px-3 py-1.5 rounded-lg transition',
              selectedPeriod === period ? 'bg-black text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
            ]"
          >
            {{ period }}
          </button>
        </div>
        
        <div v-if="selectedPeriod === 'Personalizado'" class="flex gap-2">
          <input v-model="customPeriod.start" type="date" class="px-2 py-1 border rounded text-xs" />
          <input v-model="customPeriod.end" type="date" class="px-2 py-1 border rounded text-xs" />
        </div>
      </div>
    </div>

<!-- Sub-Filters Pills Dinâmicos corrigidos -->
    <div class="flex flex-wrap items-center gap-2 text-xs">
      <button
        @click="selectedAccount = 'Todas'"
        :class="[
          'px-3 py-1 rounded-full font-medium transition',
          selectedAccount === 'Todas' ? 'bg-black text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
        ]"
      >
        <span v-if="selectedAccount === 'Todas'">✓ </span>Todas as Contas
      </button>

        <button
          v-for="conn in connectionStore.connections"
          :key="conn.id"
          @click="selectedAccount = conn.id"
          :class="[
            'px-3 py-1 rounded-full font-medium transition',
            selectedAccount === conn.id ? 'bg-black text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
          ]"
        >
          <span v-if="selectedAccount === conn.id">✓ </span>{{ (conn as any).nome_instituicao || conn.instituicao || 'Banco Conectado' }}
        </button>

      <div class="h-4 w-px bg-gray-300 mx-1"></div>

      <button
        @click="filterType = filterType === 'ENTRADAS' ? 'TODAS' : 'ENTRADAS'"
        :class="['px-3 py-1 rounded-full transition font-medium', filterType === 'ENTRADAS' ? 'bg-emerald-100 text-emerald-800' : 'bg-gray-100 text-gray-600']"
      >
        Apenas Entradas (+)
      </button>
      <button
        @click="filterType = filterType === 'SAIDAS' ? 'TODAS' : 'SAIDAS'"
        :class="['px-3 py-1 rounded-full transition font-medium', filterType === 'SAIDAS' ? 'bg-rose-100 text-rose-800' : 'bg-gray-100 text-gray-600']"
      >
        Apenas Saídas (-)
      </button>
    </div>

    <!-- Loading / Erro / Conteúdo -->
    <div v-if="loading" class="flex justify-center py-12">
      <div class="animate-spin rounded-full h-8 w-8 border-b-2 border-gray-900"></div>
    </div>

    <div v-else-if="error" class="bg-red-50 text-red-600 p-4 rounded-xl text-sm">
      {{ error }}
    </div>

    <div v-else class="grid grid-cols-1 lg:grid-cols-4 gap-6">
      <!-- Consolidação Card Left Side (Calculado Dinamicamente) -->
      <div class="bg-white rounded-2xl p-6 border border-gray-100 shadow-sm space-y-4 h-max">
        <div>
          <span class="text-[11px] font-semibold text-gray-400 uppercase tracking-wider block">Consolidação</span>
          <h3 class="text-base font-bold text-gray-900">{{ selectedPeriod }}</h3>
          <span class="inline-block mt-1 px-2.5 py-0.5 bg-gray-100 text-gray-600 rounded-full text-xs font-medium">
            {{ transacoesFiltradas.length }} Lançamentos
          </span>
        </div>

        <div class="space-y-3 pt-2">
          <div class="bg-gray-50 p-3 rounded-xl">
            <span class="text-xs text-gray-400 block">Entradas</span>
            <span class="text-sm font-bold text-emerald-600">+ {{ formatCurrency(totalEntradas) }}</span>
          </div>

          <div class="bg-gray-50 p-3 rounded-xl">
            <span class="text-xs text-gray-400 block">Saídas</span>
            <span class="text-sm font-bold text-rose-600">- {{ formatCurrency(totalSaidas) }}</span>
          </div>

          <div class="bg-black text-white p-3 rounded-xl">
            <span class="text-xs text-gray-400 block">Líquido</span>
            <span :class="['text-sm font-bold', (totalEntradas - totalSaidas) >= 0 ? 'text-emerald-400' : 'text-rose-400']">
              {{ (totalEntradas - totalSaidas) >= 0 ? '+' : '-' }} {{ formatCurrency(totalEntradas - totalSaidas) }}
            </span>
          </div>
        </div>
      </div>

      <!-- Transactions Columns (Right Side) -->
      <div class="lg:col-span-3 space-y-6">
        <p v-if="Object.keys(transacoesAgrupadas).length === 0" class="text-sm text-gray-500 bg-white p-6 rounded-2xl border border-gray-100 text-center">
          Nenhuma transação encontrada com os filtros selecionados.
        </p>

        <div v-for="(grupo, data) in transacoesAgrupadas" :key="data" class="space-y-3">
          <!-- Day Header com Data Formatada DD/MM/YYYY -->
          <div class="flex justify-between items-center text-xs font-semibold text-gray-400 tracking-wider">
            <span>{{ formatDate(data) }}</span>
            <span>- {{ formatCurrency(grupo.totalSaidas) }} • + {{ formatCurrency(grupo.totalEntradas) }}</span>
          </div>

          <!-- Cards de Transações -->
          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div
              v-for="t in grupo.itens"
              :key="t.id"
              class="bg-white rounded-2xl p-4 border border-gray-100 shadow-sm flex items-center justify-between"
            >
              <div class="flex items-center space-x-3">
                <!-- Ícone Verde para Positivo, Neutro para Saída -->
                <div :class="['p-2.5 rounded-xl', isPositive(t) ? 'bg-emerald-50 text-emerald-600' : 'bg-gray-50 text-gray-700']">
                  <ArrowDownLeft v-if="isPositive(t)" class="w-4 h-4 text-emerald-600" />
                  <ShoppingBag v-else-if="t.categoria === 'Tecnologia'" class="w-4 h-4" />
                  <ShoppingCart v-else-if="t.categoria === 'Alimentação'" class="w-4 h-4" />
                  <Receipt v-else class="w-4 h-4" />
                </div>

                <div>
                  <h4 class="font-bold text-xs text-gray-900">{{ t.descricao }}</h4>
                  <p class="text-[11px] text-gray-400">{{ t.instituicao || t.conta || 'Conta Integrada' }}</p>
                  <div class="flex items-center space-x-1.5 mt-1">
                    <span class="text-[10px] text-gray-400">{{ t.categoria || 'Geral' }}</span>
                    <span v-if="t.tipoPagamentoTag || t.formaPagamento" class="px-1.5 py-0.2 text-[9px] bg-gray-100 text-gray-600 rounded font-semibold uppercase">
                      {{ t.tipoPagamentoTag || t.formaPagamento }}
                    </span>
                  </div>
                </div>
              </div>

              <div class="text-right">
                <!-- Exibe explicitamente + ou - sem duplicidade e com verde para positivo -->
                <span :class="['font-bold text-xs block', isPositive(t) ? 'text-emerald-600' : 'text-gray-900']">
                  {{ isPositive(t) ? '+ ' : '- ' }}{{ formatCurrency(t.valor) }}
                </span>
                <span class="text-[10px] text-gray-400 block mt-1">{{ transactionTime(t) }}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
