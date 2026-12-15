"""Run with python -B inside the reference Auto-Ontology container, without a database."""
from auto_ontology.server.model_interchange.schemas import AutoOntologyModelDocument
from auto_ontology.server.model_interchange.service import _dump_yaml

def table(db, name, keys):
    return dict(id=db + name, name=name, pk=["code"], columns=[
        dict(id=db + name + k, name=k, type="text", sample_values=["omitted-secret"]) for k in keys
    ])

def database(db):
    return dict(id=db, schemas=[dict(id=db+"public",name="public",tables=[
        table(db,"supplier",["code"]),table(db,"orders",["code","supplier_code"])])])

fixture = AutoOntologyModelDocument.model_validate(dict(
    data_layer=dict(databases=[database("west"),database("east")],foreign_keys=[
        dict(source_column_id="westorderssupplier_code",target_column_id="westsuppliercode")]),
    semantic_layer=dict(terms=[dict(id="a",name="Orders",represents=["westorders"],
        columns_attributes=[dict(id="aa",name="Order code",column_id="westorderscode")])],
        sql_attributes=dict(manual=[dict(id="measure",name="Manual KPI",sql="SELECT 'omitted-sql'")])),
))
print(_dump_yaml(fixture), end="")
