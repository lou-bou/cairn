import 'models.dart';
import 'money.dart';

/// Money held in one source in one currency, in that currency's minor units.
typedef SourceBalance = ({String source, Currency currency, int amount});

/// Each source's balance per currency, from entries (in adds, out takes away) and transfers
/// (taken from one source, added to the other). Kept in the currency the money was entered in.
/// Every source appears at least once; a zero balance in a second currency is left out.
/// The same rules as sourceBalances in shared/src/sources.ts.
List<SourceBalance> sourceBalances(List<Tx> transactions, List<Transfer> transfers) {
  final sums = <String, int>{};
  final used = <String>{};
  void add(String source, Currency c, int amount) {
    final k = '$source:${c.code}';
    used.add(k);
    sums[k] = (sums[k] ?? 0) + amount;
  }

  for (final t in transactions) {
    add(t.source, t.currency, t.type == TxType.moneyIn ? t.amountOriginal : -t.amountOriginal);
  }
  for (final t in transfers) {
    add(t.fromSource, t.currency, -t.amountOriginal);
    add(t.toSource, t.currency, t.amountOriginal);
  }

  final out = <SourceBalance>[];
  for (final s in sources) {
    final rows = [
      for (final c in const [Currency.dzd, Currency.eur])
        (
          source: s.id,
          currency: c,
          amount: sums['${s.id}:${c.code}'] ?? 0,
          used: used.contains('${s.id}:${c.code}'),
        ),
    ];
    final kept = rows.where((r) => r.used && r.amount != 0).toList();
    final show = kept.isNotEmpty ? kept : [rows.where((r) => r.used).firstOrNull ?? rows.first];
    for (final r in show) {
      out.add((source: r.source, currency: r.currency, amount: r.amount));
    }
  }
  return out;
}

/// [balances] as a single amount in [currency], converted at [rateMilli].
int sourceTotalIn(Iterable<SourceBalance> balances, Currency currency, int rateMilli) {
  var total = 0;
  for (final b in balances) {
    if (b.currency == currency) {
      total += b.amount;
      continue;
    }
    final abs = b.amount.abs();
    final converted = currency == Currency.eur
        ? toEurCents(abs, b.currency, rateMilli)
        : eurToDzdCentimes(abs, rateMilli);
    total += b.amount < 0 ? -converted : converted;
  }
  return total;
}
