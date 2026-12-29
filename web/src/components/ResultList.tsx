/** What came out of a slice, one line each; what is not known is left out. */
export default function ResultList({ rows }: { rows: [name: string, value: string | null][] }) {
	return (
		<section className="section">
			<h2>Result</h2>
			<dl className="result-list">
				{rows.map(
					([name, value]) =>
						value !== null && (
							<div key={name}>
								<dt>{name}</dt>
								<dd>{value}</dd>
							</div>
						),
				)}
			</dl>
		</section>
	);
}
