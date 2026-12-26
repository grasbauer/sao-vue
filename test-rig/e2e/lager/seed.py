import sys
from decimal import Decimal

from trytond.pool import Pool
from trytond.transaction import Transaction


def seed(database):
    Pool.start()
    pool = Pool(database)
    pool.init()

    Party = pool.get("party.party")
    Address = pool.get("party.address")
    Currency = pool.get("currency.currency")
    Company = pool.get("company.company")
    User = pool.get("res.user")
    Language = pool.get("ir.lang")
    ModelData = pool.get("ir.model.data")
    Location = pool.get("stock.location")
    Template = pool.get("product.template")
    Product = pool.get("product.product")
    Move = pool.get("stock.move")

    with Transaction().start(database, 0, context={"language": "en"}):
        currencies = Currency.search([("code", "=", "EUR")])
        if currencies:
            currency, = currencies
        else:
            currency, = Currency.create([{
                "name": "Euro", "symbol": "€", "code": "EUR", "numeric_code": "978",
            }])
        company_party, customer, supplier = Party.create([
            {"name": name} for name in ("Lager Test GmbH", "Kunde Alpha", "Lieferant Beta")
        ])
        for party in (customer, supplier):
            if not party.addresses:
                Address.create([{"party": party.id, "city": "Berlin"}])
        company, = Company.create([{"party": company_party.id, "currency": currency.id}])
        admin, = User.search([("login", "=", "admin")])
        english, = Language.search([("code", "=", "en")])
        User.write([admin], {
            "companies": [("add", [company.id])],
            "company": company.id,
            "language": english.id,
        })

        warehouse = Location(ModelData.get_id("stock", "location_warehouse"))
        supplier_location = ModelData.get_id("stock", "location_supplier")
        unit = ModelData.get_id("product", "uom_unit")
        with Transaction().set_context(company=company.id):
            moves = []
            for name, list_price, cost_price, quantity in (
                ("Test Artikel A", "10.00", "5.00", 20),
                ("Test Artikel B", "25.00", "12.00", 10),
            ):
                template, = Template.create([{
                    "name": name,
                    "type": "goods",
                    "default_uom": unit,
                    "list_price": Decimal(list_price),
                }])
                product, = Product.create([{
                    "template": template.id,
                    "cost_price": Decimal(cost_price),
                }])
                moves.append({
                    "product": product.id,
                    "unit": unit,
                    "quantity": quantity,
                    "from_location": supplier_location,
                    "to_location": warehouse.storage_location.id,
                    "company": company.id,
                    "unit_price": Decimal(cost_price),
                    "currency": currency.id,
                })
            Move.do(Move.create(moves))


if __name__ == "__main__":
    seed(sys.argv[1])
