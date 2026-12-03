import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:kit/kit.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../../data/store.dart';
import '../../data/view.dart';
import '../../domain/dates.dart';
import '../../domain/models.dart';
import '../../domain/money.dart';
import '../widgets/money_input.dart';
import 'milestone_sheet.dart' show showNotices;
import 'tx_sheet.dart' show pickDate;

/// Move money between sources: pass [transfer] to edit one.
Future<void> openTransferSheet(BuildContext context, {Transfer? transfer}) =>
    showKitSheet<void>(context, builder: (_) => TransferSheet(editing: transfer));

/// Money moved from one source to another. It changes what each holds, not the balance.
class TransferSheet extends ConsumerStatefulWidget {
  const TransferSheet({super.key, this.editing});

  final Transfer? editing;

  @override
  ConsumerState<TransferSheet> createState() => _TransferSheetState();
}

class _TransferSheetState extends ConsumerState<TransferSheet> {
  late final MoneyInputController _money;
  late final TextEditingController _note;
  late String _from = widget.editing?.fromSource ?? 'cash';
  late String _to = widget.editing?.toSource ?? 'ccp';
  late String _date = widget.editing?.date ?? todayIso();
  Map<String, String> _errors = {};
  String? _formError;
  bool _busy = false;
  bool _confirmDelete = false;

  @override
  void initState() {
    super.initState();
    final e = widget.editing;
    _money = MoneyInputController(
      initial: e == null ? null : (amount: e.amountOriginal, currency: e.currency, rate: e.rate),
      defaultRate: ref.read(rateProvider),
      currency: Currency.dzd,
    );
    _note = TextEditingController(text: e?.note ?? '');
  }

  @override
  void dispose() {
    _money.dispose();
    _note.dispose();
    super.dispose();
  }

  Future<void> _run(Future<Notices> Function(CairnData data) call, String done) async {
    setState(() {
      _busy = true;
      _formError = null;
    });
    try {
      final notices = await call(ref.read(dataProvider.notifier));
      if (!mounted) return;
      HapticFeedback.mediumImpact();
      Toasts.show(done);
      showNotices(notices);
      Navigator.of(context).pop();
    } on ApiException catch (e) {
      if (mounted) setState(() => _formError = e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _submit() {
    final errors = <String, String>{};
    final values = _money.parse(errors, 'amountOriginal');
    if (_from == _to) errors['toSource'] = 'Pick a different source';
    setState(() => _errors = errors);
    if (values == null || errors.isNotEmpty) {
      HapticFeedback.heavyImpact();
      return;
    }
    final body = {
      'date': _date,
      'fromSource': _from,
      'toSource': _to,
      'amountOriginal': values.amount,
      'currency': values.currency.code,
      'rate': values.rate,
      'note': _note.text.trim(),
    };
    final editing = widget.editing;
    _run(
      (d) => editing == null ? d.createTransfer(body) : d.updateTransfer(editing.id, body),
      editing == null ? 'Moved to ${sourceName(_to)}' : 'Saved',
    );
  }

  @override
  Widget build(BuildContext context) {
    final editing = widget.editing;
    final options = [for (final s in sources) SegOption(s.id, s.name)];

    return KitSheet(
      title: editing != null ? 'Edit move' : 'Move money',
      footer: Row(
        children: [
          if (editing != null) ...[
            _confirmDelete
                ? KitButton(
                    label: 'Confirm delete',
                    variant: ButtonVariant.danger,
                    onPressed: _busy
                        ? null
                        : () => _run((d) => d.deleteTransfer(editing.id), 'Deleted'),
                  )
                : KitButton(
                    label: 'Delete',
                    icon: LucideIcons.trash2,
                    variant: ButtonVariant.ghost,
                    onPressed: () => setState(() => _confirmDelete = true),
                  ),
            const SizedBox(width: Space.s2),
          ],
          Expanded(
            child: KitButton(
              label: editing != null ? 'Save' : 'Move',
              variant: ButtonVariant.primary,
              block: true,
              busy: _busy,
              onPressed: _submit,
            ),
          ),
        ],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            'Moving money between your sources changes what each one holds, not your balance.',
            style: context.text.bodyMedium!.copyWith(color: context.kit.textMuted),
          ),
          const SizedBox(height: Space.s4),
          KitField(
            label: 'From',
            child: KitSegmented<String>(
              value: _from,
              onChanged: (v) => setState(() => _from = v),
              options: options,
            ),
          ),
          const SizedBox(height: Space.s4),
          KitField(
            label: 'To',
            error: _errors['toSource'],
            child: KitSegmented<String>(
              value: _to,
              onChanged: (v) => setState(() => _to = v),
              options: options,
            ),
          ),
          const SizedBox(height: Space.s4),
          MoneyInputFields(
            controller: _money,
            label: 'Amount',
            amountError: _errors['amountOriginal'],
            rateError: _errors['rate'],
          ),
          const SizedBox(height: Space.s4),
          KitField(
            label: 'Date',
            child: PickerField(
              value: formatDay(_date),
              icon: LucideIcons.calendar,
              onTap: () async {
                final d = await pickDate(context, _date);
                if (d != null) setState(() => _date = d);
              },
            ),
          ),
          const SizedBox(height: Space.s4),
          KitField(
            label: 'Note',
            child: TextField(
              controller: _note,
              maxLength: 500,
              textCapitalization: TextCapitalization.sentences,
              decoration: const InputDecoration(hintText: 'Optional', counterText: ''),
            ),
          ),
          if (_formError != null) ...[const SizedBox(height: Space.s3), FormError(_formError)],
        ],
      ),
    );
  }
}
