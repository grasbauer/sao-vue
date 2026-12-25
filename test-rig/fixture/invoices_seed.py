from datetime import date
from decimal import Decimal

from trytond.pool import Pool
from trytond.transaction import Transaction

from fixture import FIXTURE_PASSWORD


def create(model, **values):
    record, = Pool().get(model).create([values])
    return record


def record_id(module, name):
    return Pool().get('ir.model.data').get_id(module, name)


def seed_accounts(company):
    accounts = {}
    for name, code, kind in (
        ('Receivable', '1100', {'statement': 'balance', 'assets': True, 'receivable': True}),
        ('Payable', '2000', {'statement': 'balance', 'payable': True}),
        ('Revenue', '4000', {'statement': 'income', 'revenue': True}),
        ('Expense', '5000', {'statement': 'income', 'expense': True}),
        ('Cash', '1000', {'statement': 'balance', 'assets': True}),
    ):
        account_type = create('account.account.type', name=name, company=company.id, **kind)
        reconcilable = name in {'Receivable', 'Payable'}
        accounts[name] = create(
            'account.account', name=name, code=code, type=account_type.id,
            company=company.id, reconcile=reconcilable, party_required=reconcilable)
    return accounts


def seed_fiscalyear(company, year):
    move_sequence = create(
        'ir.sequence.strict', name=f'Moves {year}', company=company.id,
        sequence_type=record_id('account', 'sequence_type_account_move'))
    invoice_sequence = create(
        'ir.sequence.strict', name=f'Invoices {year}', company=company.id,
        sequence_type=record_id('account_invoice', 'sequence_type_account_invoice'))
    fiscalyear = create(
        'account.fiscalyear', name=str(year), company=company.id,
        start_date=date(year, 1, 1), end_date=date(year, 12, 31),
        move_sequence=move_sequence.id,
        invoice_sequences=[('create', [{
            'company': company.id,
            'out_invoice_sequence': invoice_sequence.id,
            'out_credit_note_sequence': invoice_sequence.id,
            'in_invoice_sequence': invoice_sequence.id,
            'in_credit_note_sequence': invoice_sequence.id,
        }])])
    Pool().get('account.fiscalyear').create_period([fiscalyear])


def seed_invoice_data(company, country, year):
    seed_fiscalyear(company, year)
    accounts = seed_accounts(company)
    term = create(
        'account.invoice.payment_term', name='Immediate',
        lines=[('create', [{'type': 'remainder'}])])

    Configuration = Pool().get('account.configuration')
    Configuration.write([Configuration(1)], {
        'default_account_receivable': accounts['Receivable'].id,
        'default_account_payable': accounts['Payable'].id,
        'default_category_account_revenue': accounts['Revenue'].id,
        'default_category_account_expense': accounts['Expense'].id,
        'default_customer_payment_term': term.id,
    })
    create(
        'account.invoice.payment.method', name='Cash', company=company.id,
        journal=record_id('account', 'journal_cash'),
        debit_account=accounts['Cash'].id, credit_account=accounts['Cash'].id)
    create(
        'party.party', name='Acme Customer GmbH',
        account_receivable=accounts['Receivable'].id, customer_payment_term=term.id,
        addresses=[('create', [{
            'street': 'Kundenstraße 1', 'postal_code': '10115', 'city': 'Berlin',
            'country': country.id, 'invoice': True,
        }])])

    category = create(
        'product.category', name='Services', accounting=True,
        account_revenue=accounts['Revenue'].id, account_expense=accounts['Expense'].id)
    for name, price in [('Consulting Service', '100.00'), ('Support Hour', '50.00')]:
        create(
            'product.template', name=name, type='service',
            default_uom=record_id('product', 'uom_unit'), list_price=Decimal(price),
            account_category=category.id, products=[('create', [{}])])


def populate_seed():
    Pool.start()
    pool = Pool('seed')
    pool.init()
    configuration = pool.get('account.configuration')
    year = date.today().year
    with Transaction().start('seed', 0, _lock_tables=[configuration._table]) as transaction:
        currency = create('currency.currency', name='Euro', symbol='€', code='EUR', numeric_code='978')
        create('currency.currency.rate', currency=currency.id, rate=Decimal('1.0'), date=date(year, 1, 1))
        country = create('country.country', name='Germany', code='DE', code3='DEU', code_numeric='276')
        owner = create(
            'party.party', name='Demo GmbH',
            addresses=[('create', [{
                'street': 'Demostraße 1', 'postal_code': '10115', 'city': 'Berlin', 'country': country.id,
            }])])
        company = create('company.company', party=owner.id, currency=currency.id)
        with transaction.set_context(company=company.id):
            staff = create('party.party', name='Sao Demo User')
            employee = create('company.employee', party=staff.id, company=company.id)
            create(
                'res.user', name=staff.name, login='demo', password=FIXTURE_PASSWORD,
                companies=[('add', [company.id])], company=company.id,
                employees=[('add', [employee.id])], employee=employee.id,
                groups=[('add', [record_id('account', 'group_account')])])
            seed_invoice_data(company, country, year)


if __name__ == '__main__':
    populate_seed()
