import 'package:cairn/domain/models.dart';
import 'package:cairn/domain/money.dart';
import 'package:cairn/domain/sources.dart';
import 'package:flutter_test/flutter_test.dart';

Tx tx(TxType type, String source, int amount, {Currency currency = Currency.dzd}) => Tx(
  id: '$source$amount',
  type: type,
  date: '2026-11-01',
  note: '',
  amountOriginal: amount,
  currency: currency,
  rate: 250000,
  amountEur: 0,
  categoryId: type == TxType.moneyIn ? 'income' : 'living',
  source: source,
  isAdjustment: false,
  createdAt: '',
  updatedAt: '',
);

int? held(List<SourceBalance> list, String source, [Currency c = Currency.dzd]) =>
    list.where((b) => b.source == source && b.currency == c).firstOrNull?.amount;

void main() {
  test('sums entries and transfers per source, in the currency entered', () {
    final list = sourceBalances(
      [
        tx(TxType.moneyIn, 'cash', 3000000),
        tx(TxType.moneyOut, 'cash', 500000),
        tx(TxType.moneyIn, 'bna', 5000, currency: Currency.eur),
      ],
      const [
        Transfer(
          id: 't',
          date: '2026-11-02',
          fromSource: 'cash',
          toSource: 'ccp',
          amountOriginal: 1000000,
          currency: Currency.dzd,
          rate: 250000,
          note: '',
        ),
      ],
    );
    expect(held(list, 'cash'), 1500000);
    expect(held(list, 'ccp'), 1000000);
    expect(held(list, 'bna', Currency.eur), 5000);
    expect(held(list, 'check'), 0);
    expect(list.map((b) => b.source).toSet(), {'cash', 'ccp', 'bna', 'check', 'other'});
  });

  test('converts a source to one currency', () {
    const list = <SourceBalance>[
      (source: 'cash', currency: Currency.dzd, amount: 2750000),
      (source: 'cash', currency: Currency.eur, amount: 1000),
    ];
    expect(sourceTotalIn(list, Currency.eur, 275000), 11000);
    expect(sourceTotalIn(list, Currency.dzd, 275000), 3025000);
  });
}
