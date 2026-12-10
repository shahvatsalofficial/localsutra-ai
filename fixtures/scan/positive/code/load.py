# Format sample for the LocalSutra scanner.
from transformers import AutoModel

model = AutoModel.from_pretrained("example/model", trust_remote_code=True)
