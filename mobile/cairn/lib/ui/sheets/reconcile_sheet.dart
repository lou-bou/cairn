import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:kit/kit.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../../data/store.dart';
import '../../data/view.dart';
import '../../domain/models.dart';
import '../../domain/money.dart';
import '../theme.dart';
import '../widgets/money_input.dart';
import 'milestone_sheet.dart' show showNotices;

Future<void> openReconcileSheet(BuildContext context) =>
    showKitSheet<void>(context, builder: (_) => const ReconcileSheet());

typedef _Row = ({String source, Currency currency, int app});
typedef _Line = ({String source, Currency currency, int app, int counted, int diff});

String _key(String source, Currency c) => '$source:${c.code}';

/// Count each source (blank ones are skipped), compare, then finish as-is or with adjustments.
class ReconcileSheet extends ConsumerStatefulWidget {
  const ReconcileSheet({super.key});

  @override
  ConsumerState<ReconcileSheet> createState() => _ReconcileSheetState();
}

class _ReconcileSheetState extends ConsumerState<ReconcileSheet> {
  final Map<String, TextEditingController> _inputs = {};
  final List<_Row> _extra = [];
  List<_Line>? _lines;
  String _inCategoryId = 'other';
  String _outCategoryId = '';
  Map<String, String> _errors = {};
  String? _formError;
  bool _busy = false;

  TextEditingController _input(String key) => _inputs[key] ??= TextEditingController();

  @override
  void dispose() {
    for (final c in _inputs.values) {
      c.dispose();
    }
    super.dispose();
  }

  List<_Row> _rows() {
    final balances = ref.read(sourceBalancesProvider);
    return [
      for (final s in sources) ...[
        for (final b in balances.where((b) => b.source == s.id))
          (source: b.source, currency: b.currency, app: b.amount),
        ..._extra.where((e) => e.source == s.id),
      ],
    ];
  }

  void _compare() {
    final errors = <String, String>{};
    final lines = <_Line>[];
    for (final r in _rows()) {
      final raw = _inputs[_key(r.source, r.currency)]?.text.trim() ?? '';
      if (raw.isEmpty) continue;
      try {
        final amount = parseAmount(raw, r.currency);
        lines.add((
          source: r.source,
          currency: r.currency,
          app: r.app,
          counted: amount,
          diff: amount - r.app,
        ));
      } on MoneyError catch (e) {
        errors[_key(r.source, r.currency)] = e.message;
      }
    }
    setState(() {
      _errors = errors;
      _formError = lines.isEmpty && errors.isEmpty ? 'Enter what at least one source holds.' : null;
      if (errors.isEmpty && lines.isNotEmpty) _lines = lines;
    });
    FocusScope.of(context).unfocus();
  }

  Future<void> _finish(bool adjust) async {
    final lines = _lines;
    if (lines == null) return;
    final found = lines.any((l) => l.diff > 0);
    final missing = lines.any((l) => l.diff < 0);
    final errors = <String, String>{
      if (adjust && found && _inCategoryId.isEmpty) 'inCategoryId': 'Choose a category',
      if (adjust && missing && _outCategoryId.isEmpty) 'outCategoryId': 'Choose a category',
    };
    setState(() => _errors = errors);
    if (errors.isNotEmpty) return;
    setState(() {
      _busy = true;
      _formError = null;
    });
    try {
      final notices = await ref.read(dataProvider.notifier).createReconciliation({
        'rate': ref.read(rateProvider),
        'counts': [
          for (final l in lines)
            {'source': l.source, 'currency': l.currency.code, 'countedOriginal': l.counted},
        ],
        if (adjust)
          'adjustment': {
            if (found) 'inCategoryId': _inCategoryId,
            if (missing) 'outCategoryId': _outCategoryId,
          },
      });
      if (!mounted) return;
      Toasts.show(adjust ? 'Sources adjusted to your count' : 'Count saved');
      showNotices(notices);
      Navigator.of(context).pop();
    } on ApiException catch (e) {
      setState(() => _formError = e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = context.kit;
    final money = ref.watch(moneyProvider);
    final rate = ref.watch(rateProvider);
    ref.watch(sourceBalancesProvider);
    final pending = ref.watch(pendingCountProvider).waiting;
    final lines = _lines;
    final muted = context.text.bodyMedium!.copyWith(color: t.textMuted);

    if (lines == null) {
      final rows = _rows();
      return KitSheet(
        title: 'Count your money',
        footer: KitButton(
          label: 'Compare',
          variant: ButtonVariant.primary,
          block: true,
          onPressed: _compare,
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text('Enter what each source holds. Leave a source blank to skip it.', style: muted),
            for (final s in sources) ...[
              for (final r in rows.where((r) => r.source == s.id)) ...[
                const SizedBox(height: Space.s4),
                KitField(
                  label:
                      '${s.name}${rows.where((x) => x.source == s.id).length > 1 || r.currency == Currency.eur ? ' (${r.currency.code})' : ''}',
                  error: _errors[_key(r.source, r.currency)],
                  hint: 'In the app: ${formatMoney(r.app, r.currency)}',
                  child: TextField(
                    controller: _input(_key(r.source, r.currency)),
                    keyboardType: amountKeyboard,
                    inputFormatters: amountFormatters,
                    style: context.text.bodyLarge!.num,
                    decoration: invalidIf(
                      _errors[_key(r.source, r.currency)] != null,
                      InputDecoration(
                        hintText: r.currency == Currency.eur ? '0.00' : '0',
                        suffixText: r.currency == Currency.eur ? '€' : 'DA',
                      ),
                    ),
                  ),
                ),
              ],
              if (rows.where((r) => r.source == s.id).length == 1)
                Builder(
                  builder: (context) {
                    final other = rows.firstWhere((r) => r.source == s.id).currency == Currency.dzd
                        ? Currency.eur
                        : Currency.dzd;
                    return Align(
                      alignment: Alignment.centerLeft,
                      child: Pressable(
                        onTap: () =>
                            setState(() => _extra.add((source: s.id, currency: other, app: 0))),
                        child: Padding(
                          padding: const EdgeInsets.symmetric(vertical: Space.s2),
                          child: Text(
                            '+ ${s.name} in ${other.code}',
                            style: context.text.labelMedium!.copyWith(
                              color: t.accentText,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                        ),
                      ),
                    );
                  },
                ),
            ],
            if (_formError != null) ...[const SizedBox(height: Space.s3), FormError(_formError)],
          ],
        ),
      );
    }

    int eurOf(int minor, Currency c) {
      final eur = toEurCents(minor.abs(), c, rate);
      return minor < 0 ? -eur : eur;
    }

    final totalDiff = lines.fold(0, (sum, l) => sum + eurOf(l.diff, l.currency));
    final found = lines.any((l) => l.diff > 0);
    final missing = lines.any((l) => l.diff < 0);
    final matches = !found && !missing;

    Widget row(String label, String value, {String? sub, Color? color}) => Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Expanded(child: Text(label, style: muted)),
          Column(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              Text(
                value,
                style: context.text.bodyLarge!.num.copyWith(
                  fontWeight: FontWeight.w600,
                  color: color,
                ),
              ),
              if (sub != null) Text(sub, style: context.text.bodySmall!.num),
            ],
          ),
        ],
      ),
    );

    List<ChipOption<String>> chips(TxType type) => [
      for (final c in ref.watch(categoriesProvider).where((c) => c.type == type))
        ChipOption(c.id, c.name, swatch: context.cairn.category(c.id)),
    ];

    return KitSheet(
      title: 'Count your money',
      footer: matches
          ? KitButton(
              label: 'Done',
              variant: ButtonVariant.primary,
              block: true,
              busy: _busy,
              onPressed: () => _finish(false),
            )
          : Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                KitButton(
                  label: 'Adjust',
                  variant: ButtonVariant.primary,
                  block: true,
                  busy: _busy,
                  onPressed: () => _finish(true),
                ),
                const SizedBox(height: Space.s2),
                KitButton(
                  label: 'Done without adjusting',
                  block: true,
                  onPressed: _busy ? null : () => _finish(false),
                ),
              ],
            ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (final l in lines)
            row(
              '${sourceName(l.source)} · app ${formatMoney(l.app, l.currency)}',
              formatMoney(l.counted, l.currency),
              sub: l.diff == 0 ? 'matches' : formatMoney(l.diff, l.currency, signed: true),
              color: l.diff == 0
                  ? t.positive
                  : l.diff < 0
                  ? t.negative
                  : null,
            ),
          Divider(color: t.border),
          row(
            'Difference',
            money.total(totalDiff, signed: true),
            color: totalDiff == 0 ? t.positive : null,
          ),
          const SizedBox(height: Space.s3),
          if (pending > 0) ...[
            Text(
              '$pending ${pending == 1 ? 'entry is' : 'entries are'} still waiting to sync. The '
              'server compares against its own balances, so sync first for an exact result.',
              style: context.text.bodySmall!.copyWith(color: t.warningText),
            ),
            const SizedBox(height: Space.s3),
          ],
          if (matches)
            Row(
              children: [
                Icon(LucideIcons.check, size: 18, color: t.positive),
                const SizedBox(width: Space.s2),
                Text(
                  'It matches.',
                  style: context.text.bodyLarge!.copyWith(
                    color: t.positive,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ],
            )
          else ...[
            Text(
              'Adjust adds a money in or out entry to each source that differs, so the app '
              'matches your count.',
              style: muted,
            ),
            if (found) ...[
              const SizedBox(height: Space.s4),
              KitField(
                label: 'Category for money found',
                error: _errors['inCategoryId'],
                child: KitChips<String>(
                  value: _inCategoryId,
                  onChanged: (v) => setState(() => _inCategoryId = v),
                  options: chips(TxType.moneyIn),
                ),
              ),
            ],
            if (missing) ...[
              const SizedBox(height: Space.s4),
              KitField(
                label: 'Category for money missing',
                error: _errors['outCategoryId'],
                child: KitChips<String>(
                  value: _outCategoryId,
                  onChanged: (v) => setState(() => _outCategoryId = v),
                  options: chips(TxType.moneyOut),
                ),
              ),
            ],
          ],
          const SizedBox(height: Space.s3),
          Align(
            alignment: Alignment.centerLeft,
            child: KitButton(
              label: 'Change count',
              variant: ButtonVariant.ghost,
              small: true,
              onPressed: () => setState(() => _lines = null),
            ),
          ),
          if (_formError != null) ...[const SizedBox(height: Space.s3), FormError(_formError)],
        ],
      ),
    );
  }
}
