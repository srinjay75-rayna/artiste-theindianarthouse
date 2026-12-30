export default function CollectivePriceApproval({ disabled, onApprove }) {
  return <form className="grid gap-2" onSubmit={event => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    onApprove({ is_approved: true, artworkPrice: fields.get('price'), packing: fields.get('packing') });
  }}>
    <label className="label">Artwork price before collective framing (INR)
      <input className="field" name="price" type="number" min=".01" max="100000000" step=".01" required />
    </label>
    <label className="label">Protective packing (INR)
      <input className="field" name="packing" type="number" min="0" max="1000000" step=".01" required />
    </label>
    <button className="action-btn" disabled={disabled}>Approve and publish</button>
  </form>;
}
